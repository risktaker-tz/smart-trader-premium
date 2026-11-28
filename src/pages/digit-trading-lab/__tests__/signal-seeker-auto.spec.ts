// ═══════════════════════════════════════════════════════════════════════
// SIGNAL SEEKER AUTO — dual-series implementation tests (dual-series
// master spec §14). Series A/B selection and locking (§3, §8.1, §10),
// exact §9 rotation in both filter modes, §6.1 pointer-pair consumption,
// §6.2 unsatisfiable breakout surfacing, and §12/§14.4 persistence
// migration (Series A saved values survive; Series B initializes from
// its defaults; the filter default is OFF and saved choices win).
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
    loadAllConfigs,
    processTradeResult,
    type SessionState,
    shouldRetryPurchaseAttempt,
} from '../digit-trading-engine';
import {
    createSignalSeekerController,
    type SignalSeekerCallbacks,
    type SignalSeekerController,
    type SignalSeekerControllerSnapshot,
    type SignalSeekerEngineDeps,
    type SignalSeekerPurchaseParams,
} from '../signal-seeker-controller';
import { SIGNAL_SEEKER_SERIES_B_BARRIERS, SIGNAL_SEEKER_SERIES_B_SIDES } from '../signal-seeker-strategy';

const STORAGE_KEY = 'digit_trading_lab_config';

type SettlementEntry = {
    contractId: string;
    onSettled: (profit: number, data: Record<string, unknown> | null) => void;
};

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...DEFAULT_CONFIG,
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    purchaseDuration: 1,
    durationUnit: 't',
    ...overrides,
    predictionBarriers: { ...DEFAULT_CONFIG.predictionBarriers, ...overrides.predictionBarriers },
    predictionSides: { ...DEFAULT_CONFIG.predictionSides, ...overrides.predictionSides },
    predictionBarriersB: { ...DEFAULT_CONFIG.predictionBarriersB, ...overrides.predictionBarriersB },
    predictionSidesB: { ...DEFAULT_CONFIG.predictionSidesB, ...overrides.predictionSidesB },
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

/** Default Filter-OFF sample (percentages 9.0/9.0/10.0/10.7/10.7/10.6/
 * 10.0×4): every Series-A stage gate passes — §8.3.2 then prefers the
 * enhanced Over 2 at Stage 1. */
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

/** Everything qualifies (0,1,6,7,8,9 at 5% — every required-digit set
 * passes the inclusive 9.8% gate). */
/** A window where EVERY stage's losing-digit set averages 9.5% (digit 5
 * absorbs the remainder — it is a winning digit for every contract):
 * ALL FOUR stages qualify on it in BOTH tiers. */
const ALL_STAGE_SEED = [
    ...Array(95).fill(0),
    ...Array(95).fill(1),
    ...Array(95).fill(2),
    ...Array(95).fill(3),
    ...Array(95).fill(4),
    ...Array(145).fill(5),
    ...Array(95).fill(6),
    ...Array(95).fill(7),
    ...Array(95).fill(8),
    ...Array(95).fill(9),
];

/** A FAIR 10%-per-digit 1000-tick window with explicit per-digit counts
 * (the remainder spreads evenly over digits without an explicit count). */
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

describe('Signal Seeker Auto — dual series', () => {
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
        purchaseResults: Array<Record<string, unknown>>;
        lastSnapshot: SignalSeekerControllerSnapshot | null;
        purchases: Array<SignalSeekerPurchaseParams>;
        seedBySymbol: Record<string, number[]>;
        tickCleanups: Array<jest.Mock>;
        flush: () => Promise<void>;
        settleLast: (profit: number) => Promise<void>;
        waitMs: (ms: number) => Promise<void>;
        waitForPurchases: (count: number, capMs?: number) => Promise<void>;
    };

    const buildHarness = (configOverrides: Partial<ContractTypeConfig> = {}, markets = ['A', 'B', 'C', 'D', 'E']) => {
        const config = makeConfig(configOverrides);
        const session = makeSession(config);
        const settlements: SettlementEntry[] = [];
        const purchaseResults: Array<DigitContractPurchaseResult> = [];
        const purchases: Array<SignalSeekerPurchaseParams> = [];
        const seedBySymbol: Record<string, number[]> = {};
        const tickCleanups: Array<jest.Mock> = [];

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
                    (
                        harness as unknown as {
                            lastTickHandler?: (info: { digit: number | null; active: boolean }) => void;
                        }
                    ).lastTickHandler = _onTick;
                    const cleanup = jest.fn();
                    tickCleanups.push(cleanup);
                    return cleanup;
                }
            ),
            fetchRecentDigits: jest.fn(async (symbol: string) => [...(seedBySymbol[symbol] ?? DEFAULT_SS_SEED)]),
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
            subscribeSettlement: jest.fn((contractId: string, onSettled: SettlementEntry['onSettled']) => {
                settlements.push({ contractId, onSettled });
                return {
                    unsubscribe: () => {
                        const index = settlements.findIndex(entry => entry.contractId === contractId);
                        if (index >= 0) settlements.splice(index, 1);
                    },
                };
            }),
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
            for (let index = 0; index < 60; index += 1) await Promise.resolve();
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
            purchaseResults,
            lastSnapshot: null as SignalSeekerControllerSnapshot | null,
            purchases,
            seedBySymbol,
            tickCleanups,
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
        };
        harness = harnessLocal as never;
        return harnessLocal;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        // Deterministic fresh-cycle series selection: 0 → Series A,
        // 0.99 → Series B (§8.1 randomness is asserted explicitly).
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
        localStorage.clear();
    });

    it('AUTO-01 (§8.3/§14.11): filter OFF — DETERMINISTIC selection: lowest standard average wins, ties cycle after the last market, no randomness', async () => {
        jest.useRealTimers();
        const local = buildHarness({}, ['A', 'B']);
        // p0=p1=5 (Over 1 avg 5.0), p2=20 (enhanced avg 10 + cap breach),
        // p8=p9=9 (Under 8 avg 9.0), p7=10.4 (Under 7 cap breach).
        const profileQ = [
            ...Array(50).fill(0),
            ...Array(50).fill(1),
            ...Array(200).fill(2),
            ...Array(104).fill(3),
            ...Array(104).fill(4),
            ...Array(104).fill(5),
            ...Array(104).fill(6),
            ...Array(104).fill(7),
            ...Array(90).fill(8),
            ...Array(90).fill(9),
        ];
        local.seedBySymbol.A = profileQ;
        local.seedBySymbol.B = profileQ;
        local.controller.start();
        await local.flush();
        // No enhanced candidate qualifies anywhere → STANDARD tier → the
        // lowest average (5.0 on A) wins: Series A Over 1 on market A.
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 1 });
        expect(local.lastSnapshot?.series).toBe('A');

        // S1 WIN → fresh scan excluding A: B's standard candidates tie at
        // 9.0 → cyclic order after A picks B, Series A before B.
        await local.settleLast(0.5);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 1 });
        expect(local.lastSnapshot?.series).toBe('A');

        // S1 WIN again → only A is scannable → its 5.0 average wins again
        // (revisiting A is legal: B intervened — §9.2).
        await local.settleLast(0.5);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 1 });
        local.controller.stop();
    }, 30000);

    it('AUTO-02 (§8.3.2/§14.13): filter OFF — the ENHANCED tier is preferred and a Stage 1 Under 7 LOSS goes to Series B Stage 2 Over 3, NEVER Stage 3', async () => {
        jest.useRealTimers();
        const local = buildHarness({}, ['A', 'B', 'C']);
        // p0=12, p1=5, p2=5, p3=5, p4-p6=15, p7=8, p8=p9=10:
        // A-enhanced Over 2 blocked by the 10% cap (digit 0 at 12);
        // B-enhanced Under 7 avg 9.333 <= 9.8 with all digits <= 10 — the
        // ONLY enhanced candidate → the ENHANCED tier wins (§8.3.2).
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
        local.seedBySymbol.A = profileP;
        local.seedBySymbol.B = profileP;
        local.seedBySymbol.C = profileP;
        local.controller.start();
        await local.flush();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 7 });
        expect(local.lastSnapshot?.series).toBe('B');

        // S1 WIN → fresh scan excluding A → B (cyclic) → Under 7 again.
        await local.settleLast(0.5);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 7 });

        // S1 LOSS → the series STAYS B and Stage 2 = Over 3 fast-scans
        // the OTHER markets (never the preceding purchase B): A and C
        // both average 6.75 <= 10, cyclic-first after B → C Over 3.
        await local.settleLast(-0.5);
        await local.waitForPurchases(3);
        expect(local.purchases[2]).toMatchObject({ symbol: 'C', contractType: 'DIGITOVER', barrier: 3 });
        expect(local.lastSnapshot?.series).toBe('B');
        expect(local.lastSnapshot?.phase).toBe('FIRST_UNDER_6'); // stage 2 identity

        // S2 WIN → fresh Stage 1 again (enhanced tier, scan excludes C → A).
        await local.settleLast(0.5);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 7 });
        local.controller.stop();
    }, 30000);

    it('AUTO-03 (§8.3/§14.17): the unified fresh Stage 1 assesses BOTH series on EVERY selected market — the strongest qualified candidate wins and locks its series', async () => {
        jest.useRealTimers();
        const local = buildHarness({}, ['A', 'B']);
        // A: digits 8/9 NEVER occur → the STANDARD Under 8 average is 0.0%
        // (Over 1 fails at (12.5+12.5)/2 = 12.5; the enhanced candidates
        // fail their caps/averages).
        local.seedBySymbol.A = fairWith({ 8: 0, 9: 0 });
        // B: the fair baseline qualifies ONLY the standard tier (every
        // enhanced average sits exactly at 10.0 > 9.8).
        local.seedBySymbol.B = fairWith({});
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        // The §8.3 selection is GLOBAL across both series and both
        // markets: A's Under 8 (avg 0.0%) beats B's standard candidates
        // (avg 10.0%) → Series A locks, no pointer ticks ever needed.
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITUNDER', barrier: 8 });
        // The Under-8 contract belongs to the UNDER-side series B — the
        // strongest candidate across BOTH series and BOTH markets locks
        // Series B for the recovery cycle (§3), no pointer ticks needed.
        expect(local.lastSnapshot?.series).toBe('B');

        // Locked: the Under-side Stage 1 LOSS → Stage 2 = the recovery
        // contract of the UNDER-side series (Over 3), scanned on the
        // OTHER market (A excluded by strict rotation) — B qualifies at
        // exactly 10.0.
        await local.settleLast(-0.5);
        await local.waitMs(800);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 3 });
        local.controller.stop();
    });

    it('AUTO-04 (§9/§14.14): strict rotation — the previous market is excluded for Stage 2 regardless of direction or barrier', async () => {
        jest.useRealTimers();
        // Series A with stage 2 customized to OVER 6 — the SAME direction
        // as stage 1's Over 1. The unified §9 rule is STRICTER than the
        // old opposite-direction exception: the same market is NEVER
        // reused for the next purchase, in ANY direction.
        const local = buildHarness(
            {
                predictionSides: { ...DEFAULT_CONFIG.predictionSides, stage_2_first_under: 'over' },
                predictionBarriers: { ...DEFAULT_CONFIG.predictionBarriers, stage_2_first_under: 6 },
            },
            ['A', 'B']
        );
        // A: p0=p1=5, p2=11 (kills the enhanced cap), rest ~11.4 → ONLY
        // the standard Over 1 qualifies (avg 5.0).
        local.seedBySymbol.A = fairWith({ 0: 50, 1: 50, 2: 110 });
        // B: the fair baseline — Over 6's average (0..6) is exactly 10.0.
        local.seedBySymbol.B = fairWith({});
        local.controller.start();
        await local.flush();
        await local.waitMs(700);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER', barrier: 1 });

        // S1 LOSS → stage 2 (the USER's Over 6): A is EXCLUDED (strict
        // rotation) even though its stats qualify → B qualifies Over 6 at
        // exactly 10.0 → purchases there, percentage-only.
        await local.settleLast(-0.5);
        await local.waitMs(800);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 6 });
        local.controller.stop();
    });

    it('AUTO-PERSIST (§12/§14.4): saved Series A values survive; absent Series B initializes from its defaults; obsolete filter settings are ignored', () => {
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                signal_seeker: {
                    predictionSides: { stage_1_initial_over: 'under', stage_2_first_under: 'over' },
                    predictionBarriers: { stage_1_initial_over: 4, stage_2_first_under: 5 },
                    marketQualificationFilter: true,
                    filterOnThresholdA1: 12.5,
                },
            })
        );
        const loaded = loadAllConfigs().signal_seeker;
        // Series A = the EXISTING predictionBarriers/predictionSides blob —
        // the user's customized values migrated untouched.
        expect(loaded.predictionSides.stage_1_initial_over).toBe('under');
        expect(loaded.predictionSides.stage_2_first_under).toBe('over');
        expect(loaded.predictionSides.stage_3_recovery_over).toBe('over'); // untouched default
        expect(loaded.predictionBarriers.stage_1_initial_over).toBe(4);
        expect(loaded.predictionBarriers.stage_2_first_under).toBe(5);
        // Series B had NO saved values → the §2.1 defaults initialize it —
        // never copied from Series A.
        expect(loaded.predictionSidesB).toEqual(SIGNAL_SEEKER_SERIES_B_SIDES);
        expect(loaded.predictionBarriersB).toEqual(SIGNAL_SEEKER_SERIES_B_BARRIERS);
        // The REMOVED Market Qualification Filter and its per-digit
        // thresholds are safely ignored: neither the tool's baseline nor
        // the code declares them anymore, so the stale stored values can
        // never influence execution (matrix #1/#32 — unrelated saved
        // preferences stay intact).
        expect('marketQualificationFilter' in DEFAULT_CONFIG).toBe(false);
        expect('filterOnThresholdA1' in DEFAULT_CONFIG).toBe(false);
        // §2.2/§8/§12 — the v2 slots initialize from their defaults where
        // nothing is saved: enhanced Over 2 / Under 7, 10.0/9.8/10.0 tiers.
        expect(loaded.predictionSideEnhancedA).toBe('over');
        expect(loaded.predictionBarrierEnhancedA).toBe(2);
        expect(loaded.predictionSideEnhancedB).toBe('under');
        expect(loaded.predictionBarrierEnhancedB).toBe(7);
        expect(loaded.filterOffStandardAvgB).toBe(10.0);
        expect(loaded.filterOffEnhancedAvgB).toBe(9.8);
        expect(loaded.filterOffEnhancedCapB).toBe(10.0);
    });

    it('AUTO-PERSIST (§4): corrupt Series B values fall back to B defaults; unrelated saved preferences stay intact', () => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ signal_seeker: {} }));
        expect(loadAllConfigs().signal_seeker.predictionBarriersB).toEqual(SIGNAL_SEEKER_SERIES_B_BARRIERS);

        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                signal_seeker: { predictionBarriersB: { stage_1_initial_over: 99 } },
            })
        );
        const loaded = loadAllConfigs().signal_seeker;
        expect(loaded.predictionBarriersB.stage_1_initial_over).toBe(8); // B default, side-valid only

        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                signal_seeker: {
                    predictionSidesB: { stage_2_first_under: 'under' },
                    predictionBarriersB: { stage_2_first_under: 42 },
                },
            })
        );
        // The corrupt 42 is out of Under's 1–9 range → falls back to the
        // stage's Series B default (3); the side sanitizes to 'under'.
        const repaired = loadAllConfigs().signal_seeker;
        expect(repaired.predictionSidesB.stage_2_first_under).toBe('under');
        expect(repaired.predictionBarriersB.stage_2_first_under).toBe(3);

        // §14.26 — v2 slots: saved decimals preserved; corrupt values fall
        // back to their own defaults.
        localStorage.setItem(
            STORAGE_KEY,
            JSON.stringify({
                signal_seeker: {
                    predictionBarrierEnhancedA: 4,
                    predictionSideEnhancedB: 'over',
                    filterOffEnhancedCapA: 10.5,
                    filterOffStandardAvgB: 'garbage',
                },
            })
        );
        const v2 = loadAllConfigs().signal_seeker;
        expect(v2.predictionBarrierEnhancedA).toBe(4);
        expect(v2.predictionSideEnhancedB).toBe('over');
        expect(v2.filterOffEnhancedCapA).toBe(10.5);
        expect(v2.filterOffStandardAvgB).toBe(10.0); // corrupt → default
        expect(v2.filterOffEnhancedAvgB).toBe(9.8); // untouched default
    });

    it('AUTO-ERR (§11): a transient purchase failure keeps the run alive — bounded pause, then the SAME step retries', async () => {
        (Math.random as jest.Mock).mockReturnValue(0);
        const local = buildHarness({}, ['A', 'B']);
        local.purchaseResults.push(
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response'),
            errorResult('No proposal response') // the whole 5-attempt burst fails
        );
        local.controller.start();
        await local.flush();
        // The 5-attempt burst failed → explicit paused state, run alive.
        expect(local.purchases).toHaveLength(5);
        expect(local.lastSnapshot?.pausedReason).toMatch(/purchase error/);
        expect(local.lastSnapshot?.running).toBe(true);
        await jest.advanceTimersByTimeAsync(5000);
        await local.flush();
        expect(local.purchases).toHaveLength(6); // retried and accepted
        expect(local.lastSnapshot?.pausedReason).toBeNull();
        local.controller.stop();
    });

    // ═══ Zombie-socket scan reads (execution-reliability spec §5/§7/§8) ═══
    // The settlement transport already documents the failure mode: a
    // half-open socket keeps readyState OPEN while every read waits
    // forever. The Stage 2 scan's data reads (ticks_history,
    // contracts_for) ride the SAME socket — a hung read after a
    // confirmed Stage 1 loss must never park the loop silently while
    // the run still shows RUNNING (the reported Stage 2 deadlock).
    it('AUTO-HANG-01 (§7/§8): a hung tick-history read after a Stage 1 loss cannot park the Stage 2 scan — bounded reads, surfaced wait, revival, automatic recovery', async () => {
        jest.useRealTimers();
        (Math.random as jest.Mock).mockReturnValue(0);
        const local = buildHarness({}, ['A', 'B']);
        local.deps.scanReadTimeoutMs = 150;
        const revive = jest.fn();
        local.deps.reviveConnection = revive;
        local.controller.start();
        await local.flush();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A' });
        // Let the ≤1 s scan cache go stale — in production the contract
        // settles seconds after the buy, so the first Stage 2 pass must
        // actually REFETCH (this is the hung read; a fresh cache would
        // pre-empt it).
        await local.waitMs(1200);

        // Stage 1 LOSS confirmed → Stage 2 activates. The socket is now a
        // zombie: every ticks_history read hangs forever.
        let historyHung = true;
        (local.deps.fetchRecentDigits as jest.Mock).mockImplementation(async () => {
            if (historyHung) return new Promise<number[]>(() => undefined);
            return [...DEFAULT_SS_SEED];
        });
        await local.settleLast(-0.5);

        // The stall is surfaced honestly (never silent), the connection
        // revival fires after the bounded failures, and once the socket
        // answers again the Stage 2 recovery purchase happens WITHOUT
        // any user action (continuous execution, §8).
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline && revive.mock.calls.length === 0) {
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        expect(revive).toHaveBeenCalled();
        expect(local.callbacks.notify).toHaveBeenCalledWith(
            expect.stringMatching(/timed out|reviving/i),
            expect.any(String)
        );
        expect(local.lastSnapshot?.running).toBe(true);
        expect(local.purchases).toHaveLength(1); // nothing unqualified was bought while waiting

        historyHung = false; // the revived connection answers again
        await local.waitForPurchases(2, 8000);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.lastSnapshot?.phase).toBe('FIRST_UNDER_6');

        // The full cycle continues: Stage 2 WIN → fresh Stage 1 purchase.
        await local.settleLast(0.5);
        await local.waitForPurchases(3, 8000);
        expect(local.purchases[2]).toMatchObject({ symbol: 'A', contractType: 'DIGITOVER' });
        local.controller.stop();
    }, 25000);

    it('AUTO-HANG-02 (§5.1/§7): a hung contracts_for read on one market is skipped — the other selected markets keep trading', async () => {
        jest.useRealTimers();
        (Math.random as jest.Mock).mockReturnValue(0);
        const local = buildHarness({}, ['A', 'B']);
        local.deps.scanReadTimeoutMs = 150;
        local.controller.start();
        await local.flush();
        await local.waitForPurchases(1);
        expect(local.purchases[0]).toMatchObject({ symbol: 'A' });

        // A NEW market becomes eligible mid-run (uncached — its
        // contracts_for read has never run) and its read hangs forever.
        local.markets.push({ symbol: 'C', displayName: 'Market C' });
        (local.deps.getMarketContractTypes as jest.Mock).mockImplementation(async (symbol: string) => {
            if (symbol === 'C') return new Promise<string[]>(() => undefined);
            return ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD'];
        });
        await local.settleLast(-0.5);

        // Stage 2 must trade the OTHER qualifying market (B) — the hung
        // availability read on C is bounded and skipped, never a silent
        // park of the whole loop.
        await local.waitForPurchases(2, 8000);
        expect(local.purchases[1]).toMatchObject({ symbol: 'B', contractType: 'DIGITUNDER', barrier: 6 });
        expect(local.lastSnapshot?.running).toBe(true);
        local.controller.stop();
    }, 25000);

    // ═══ Unified-lifecycle regression matrix (reconstruction spec §12) ═══
    it('CYC-01 (matrix #10/#16/#21/#22/#25/#26/#28/#33/#35): repeated full four-stage cycles — every WIN returns to Stage 1, strict rotation holds, per-purchase stakes stay the MM stake, ONE purchase per settlement', async () => {
        jest.useRealTimers();
        const local = buildHarness({}, ['A', 'B', 'C', 'D', 'E']);
        // Every market: the all-stages seed — every stage's gate
        // qualifies (standard 10.0 AND enhanced 9.8), so the §8.3 global
        // pool prefers the ENHANCED tier (§8.3.2): Stage 1 and Stage 3
        // trade the enhanced Over 2 (Series A), Stages 2/4 the Under 6
        // recovery. Ties resolve cyclically after the last purchased
        // market with Series A before B.
        for (const symbol of ['A', 'B', 'C', 'D', 'E']) local.seedBySymbol[symbol] = ALL_STAGE_SEED;
        local.controller.start();
        await local.waitForPurchases(1, 8000);

        // The full scripted lifecycle: each pick is the cyclic-first
        // market AFTER the last purchased one. Stage 1 and Stage 3 trade
        // the ENHANCED Over 2 (Series A stays locked — its own contract);
        // Stages 2/4 trade the Under 6 recovery (standard tier).
        const script: Array<{ stage: string; symbol: string; type: string; barrier: number; settle: number }> = [
            { stage: 'S1', symbol: 'A', type: 'DIGITOVER', barrier: 2, settle: 0.5 }, // WIN → S1 (#8)
            { stage: 'S1', symbol: 'B', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S2 (#4)
            { stage: 'S2', symbol: 'C', type: 'DIGITUNDER', barrier: 6, settle: -0.5 }, // LOSS → S3 (#11)
            { stage: 'S3', symbol: 'D', type: 'DIGITOVER', barrier: 2, settle: 0.5 }, // WIN → S1 (#16)
            { stage: 'S1', symbol: 'E', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S2
            { stage: 'S2', symbol: 'A', type: 'DIGITUNDER', barrier: 6, settle: -0.5 }, // LOSS → S3
            { stage: 'S3', symbol: 'B', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S4 (#17)
            { stage: 'S4', symbol: 'C', type: 'DIGITUNDER', barrier: 6, settle: 0.5 }, // WIN → S1 (#21)
            { stage: 'S1', symbol: 'D', type: 'DIGITOVER', barrier: 2, settle: 0.5 }, // WIN → S1 (#8)
            { stage: 'S1', symbol: 'E', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S2
            { stage: 'S2', symbol: 'A', type: 'DIGITUNDER', barrier: 6, settle: 0.5 }, // WIN → S1 (#10)
            { stage: 'S1', symbol: 'B', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S2
            { stage: 'S2', symbol: 'C', type: 'DIGITUNDER', barrier: 6, settle: -0.5 }, // LOSS → S3
            { stage: 'S3', symbol: 'D', type: 'DIGITOVER', barrier: 2, settle: -0.5 }, // LOSS → S4 (#17)
            { stage: 'S4', symbol: 'E', type: 'DIGITUNDER', barrier: 6, settle: -0.5 }, // LOSS → S1 (#21)
            { stage: 'S1', symbol: 'A', type: 'DIGITOVER', barrier: 2, settle: 0.5 }, // the cycle continues
        ];
        for (let index = 0; index < script.length; index += 1) {
            const step = script[index];
            await local.waitForPurchases(index + 1, 8000);
            expect(local.purchases[index]).toMatchObject({
                symbol: step.symbol,
                contractType: step.type,
                barrier: step.barrier,
            });
            expect(local.lastSnapshot?.running).toBe(true);
            await local.settleLast(step.settle);
            await local.waitMs(80);
        }
        // Strict rotation across EVERY consecutive pair (matrix #22) —
        // a market may return only after another purchase in between.
        for (let index = 1; index < local.purchases.length; index += 1) {
            expect(local.purchases[index].symbol).not.toBe(local.purchases[index - 1].symbol);
        }
        // ONE purchase per settlement (matrix #28): no duplicates even
        // though EVERY market qualified for EVERY stage simultaneously —
        // and the run does NOT stall after the scripted window: the last
        // settlement already produced the NEXT cycle's purchase (16
        // scripted + 1 = continuous execution, matrix #35).
        expect(local.purchases).toHaveLength(script.length + 1);
        expect(local.purchases[script.length]).toMatchObject({ symbol: 'B', contractType: 'DIGITOVER', barrier: 2 });
        // Per-market analysis defaults (matrix #25): every scan fetch
        // requests the configured 1,000-tick window.
        const fetchCalls = (local.deps.fetchRecentDigits as jest.Mock).mock.calls as Array<[string, number]>;
        expect(fetchCalls.length).toBeGreaterThan(0);
        for (const [, count] of fetchCalls) expect(count).toBe(1000);
        // Subscription ownership (matrix #26): every stream open is
        // matched by the previous stream's cleanup — at most ONE live
        // owned stream at any moment.
        const opens = (local.deps.openTickStream as jest.Mock).mock.calls.length;
        const closed = local.tickCleanups.filter(cleanup => cleanup.mock.calls.length > 0).length;
        expect(opens).toBeGreaterThanOrEqual(closed);
        expect(opens - closed).toBeLessThanOrEqual(1);
        // Drawer/journal truthfulness (matrix #33): every settled trade
        // published EXACTLY once with its real realized P/L.
        const settledProfits = (local.callbacks.publishSettledContract as jest.Mock).mock.calls.map(
            call => (call[0] as { profit: number }).profit
        );
        expect(settledProfits.filter(profit => profit === 0.5)).toHaveLength(
            script.filter(step => step.settle === 0.5).length
        );
        expect(settledProfits.filter(profit => profit === -0.5)).toHaveLength(
            script.filter(step => step.settle === -0.5).length
        );
        expect(local.callbacks.reportError).not.toHaveBeenCalled();
        local.controller.stop();
    }, 60000);

    it('MM-01 (matrix #29): money management runs CONTINUOUSLY across stages — a martingale loss doubles the stake into Stages 2, 3 and 4, a win resets it', async () => {
        jest.useRealTimers();
        const local = buildHarness(
            { mmType: 'martingale', mmParam: 2, activationTrigger: 'loss', activationCount: 1 },
            ['A', 'B', 'C']
        );
        for (const symbol of ['A', 'B', 'C']) local.seedBySymbol[symbol] = ALL_STAGE_SEED;
        local.controller.start();
        await local.waitForPurchases(1, 8000);
        const base = local.purchases[0].stake;
        expect(base).toBeGreaterThan(0);
        // Stage 1 trades the enhanced Over 2 (the ONLY qualifying tier).
        expect(local.purchases[0]).toMatchObject({ contractType: 'DIGITOVER', barrier: 2 });

        await local.settleLast(-base); // S1 LOSS
        await local.waitForPurchases(2, 8000);
        expect(local.purchases[1].stake).toBeCloseTo(base * 2, 6); // S2 stake = doubled
        await local.settleLast(-base * 2); // S2 LOSS
        await local.waitForPurchases(3, 8000);
        expect(local.purchases[2].stake).toBeCloseTo(base * 4, 6); // S3 stake = doubled again
        await local.settleLast(-base * 4); // S3 LOSS
        await local.waitForPurchases(4, 8000);
        expect(local.purchases[3].stake).toBeCloseTo(base * 8, 6); // S4 stake = doubled again
        await local.settleLast(base * 8); // S4 WIN → S1
        await local.waitForPurchases(5, 8000);
        expect(local.purchases[4].stake).toBeCloseTo(base, 6); // the win resets the MM
        local.controller.stop();
    }, 30000);

    it('STG3-CAP (matrix #12/#13/#15): Stage 3 compares BOTH sides on every market — a candidate whose average passes but whose digit breaks the 10% cap is REJECTED, and the strongest clean side wins', async () => {
        jest.useRealTimers();
        const local = buildHarness({}, ['A', 'B', 'C', 'D', 'E']);
        // A/B: the fair baseline — only the STANDARD tier qualifies
        // (every enhanced average sits at 10.0 > 9.8).
        local.seedBySymbol.A = fairWith({});
        local.seedBySymbol.B = fairWith({});
        // C: Under 7's average is 9.5 (passes) BUT digit 8 sits at 10.5 —
        // over the ENHANCED per-digit cap → REJECTED; Over 2's average
        // (10.23) also fails → C offers NO enhanced candidate.
        local.seedBySymbol.C = fairWith({ 7: 90, 8: 105, 9: 90 });
        // D: Over 2's average is exactly 9.0 with every digit at/below the
        // cap → the ONLY clean enhanced candidate. It IS a Stage-1
        // candidate too (enhanced slot §2.2) → Stage 1 trades it first.
        local.seedBySymbol.D = fairWith({ 0: 90, 1: 90, 2: 90 });
        // E: the fair baseline fails both enhanced averages (10.0 > 9.8).
        local.seedBySymbol.E = fairWith({});
        local.controller.start();
        await local.waitForPurchases(1, 8000);
        // Stage 1: the GLOBAL §8.3 pool prefers the ENHANCED tier whenever
        // ANY enhanced candidate qualifies — D's Over 2 (avg 9.0) beats
        // every standard candidate (10.0). An enhanced Over 2 inside
        // Stage 1 remains a STAGE 1 trade — never mistaken for Stage 3.
        expect(local.purchases[0]).toMatchObject({ symbol: 'D', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.phase).toBe('NORMAL_OVER_1');
        await local.settleLast(-0.5); // S1 LOSS (Over-side) → S2
        await local.waitForPurchases(2, 8000);
        // S2: D excluded → C's Under 6 average (10.2+9.0+10.5+9.0)/3 =
        // 9.67 <= 10.0 qualifies → C trades the recovery.
        expect(local.purchases[1]).toMatchObject({ symbol: 'C', contractType: 'DIGITUNDER', barrier: 6 });
        await local.settleLast(-0.5); // S2 LOSS → S3
        await local.waitForPurchases(3, 8000);
        // Stage 3 independently evaluated BOTH configured sides (Over 2 /
        // Under 7) on D, E, A and B: C was EXCLUDED by rotation; C's cap-
        // broken Under 7 would have been rejected anyway; the strongest
        // CLEAN side — D's Over 2 (avg 9.0, every digit <= 10) — wins.
        expect(local.purchases[2]).toMatchObject({ symbol: 'D', contractType: 'DIGITOVER', barrier: 2 });
        expect(local.lastSnapshot?.phase).toBe('OVER_2');
        local.controller.stop();
    }, 30000);
});

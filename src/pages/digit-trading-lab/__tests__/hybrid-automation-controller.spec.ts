// ═══════════════════════════════════════════════════════════════════════
// Hybrid Automation controller — integration tests with mocked broker
// responses (blueprint §10). The controller runs against the REAL
// money-management engine (calculateNextStake / processTradeResult /
// evaluateSessionRiskStops) while the per-market feeds, purchases and
// settlements are injected fakes. Proves: signal-gated purchases only,
// the strict no-consecutive-same-market rotation, exactly one live
// execution, one transition per confirmed settlement, Martingale
// continuity across stages, risk stops, and reconnect safety.
// ═══════════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import {
    calculateNextStake,
    type ContractTypeConfig,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    evaluateSessionRiskStops,
    getSettlementPollInterval,
    isPurchaseBlocked,
    processTradeResult,
    type SessionState,
    shouldRetryPurchaseAttempt,
} from '../digit-trading-engine';
import {
    createHybridAutomationController,
    type HybridCallbacks,
    type HybridController,
    type HybridControllerSnapshot,
    type HybridEngineDeps,
    type HybridMarketEvent,
    type HybridPurchaseControl,
    type HybridPurchaseParams,
} from '../hybrid-automation-controller';
import { getHybridLatencySamples, resetHybridLatencySamples } from '../hybrid-automation-latency';

type SettlementEntry = {
    contractId: string;
    onSettled: (profit: number, data: Record<string, unknown> | null) => void;
};

/** A differs Pattern-A window: digits 1/2 tie at the top (A), 0 is the
 * unique least digit, everything else mid-field. Trailing 3 clears any
 * seed-run streaks without touching the pattern. */
const DIFFERS_A_SEED = [
    ...Array(30).fill(1),
    ...Array(30).fill(2),
    ...Array(5).fill(0),
    ...Array(19).fill(3),
    ...Array(19).fill(4),
    ...Array(19).fill(5),
    ...Array(19).fill(6),
    ...Array(19).fill(7),
    ...Array(19).fill(8),
    ...Array(19).fill(9),
    3,
];

/** Drive a full differs Pattern-A signal on a market: arm tick (the
 * least digit 0) then the breakout tick. */
const DIFFERS_SIGNAL_TICKS = [0, 5];

/** Drive a recovery Over signal: three 0–2 ticks then a 4–8 breakout. */
const RECOVERY_OVER_TICKS = [0, 0, 0, 7];

/** Drive a recovery Under signal under the DEFAULT Under prediction 8:
 * two 9s (strictly above 8) then a breakout into 1–7 (never 0). */
const RECOVERY_UNDER_TICKS = [9, 9, 9, 4];

describe('Hybrid Automation controller', () => {
    let harness: {
        controller: HybridController;
        deps: HybridEngineDeps;
        callbacks: jest.Mocked<HybridCallbacks>;
        config: ContractTypeConfig;
        session: SessionState;
        markets: string[];
        contractSupport: Record<string, string[]>;
        patchConfig: (patch: Partial<ContractTypeConfig>) => void;
        patchContractTypes: (map: Record<string, string[]>) => void;
        running: boolean;
        settlements: SettlementEntry[];
        purchases: HybridPurchaseParams[];
        purchaseControls: (HybridPurchaseControl | undefined)[];
        settlementSubscriptions: Array<{
            contractId: string;
            pollInterval?: number;
            expectedSettleEpoch?: number | null;
            options?: Record<string, unknown>;
        }>;
        purchaseError: string | null;
        emitTick: (symbol: string, digit: number) => void;
        reseed: (symbol: string, digits: number[]) => void;
        lastSnapshot: HybridControllerSnapshot | null;
        flush: () => Promise<void>;
        settleLast: (profit: number) => Promise<void>;
        waitForPurchases: (count: number, capMs?: number) => Promise<void>;
        waitForCondition: (predicate: () => boolean, capMs?: number) => Promise<void>;
    };

    const buildHarness = (marketList: string[] = ['R_10', 'R_20', 'R_30']): typeof harness => {
        jest.useRealTimers();
        const abort = new AbortController();
        const config: ContractTypeConfig = {
            ...DEFAULT_CONFIG,
            takeProfit: 0,
            stopLoss: 0,
            tradeLimit: 0,
            purchaseDuration: 1,
            durationUnit: 't',
            mmType: 'martingale',
            mmParam: 2,
            activationTrigger: 'loss',
            hybridOverBarrier: 2,
            hybridUnderBarrier: 8,
        };
        const session: SessionState = {
            ...DEFAULT_SESSION,
            isRunning: true,
            currentStake: calculateNextStake(config, DEFAULT_SESSION, 1000),
        };
        const settlements: SettlementEntry[] = [];
        const purchases: HybridPurchaseParams[] = [];
        const purchaseControls: (HybridPurchaseControl | undefined)[] = [];
        const settlementSubscriptions: Array<{
            contractId: string;
            pollInterval?: number;
            expectedSettleEpoch?: number | null;
            options?: Record<string, unknown>;
        }> = [];
        const handlers = new Map<string, (event: HybridMarketEvent) => void>();
        const feedSeq = new Map<string, number>();
        let contractTypes: Record<string, string[]> = {};
        let purchaseError: string | null = null;

        const callbacks: jest.Mocked<HybridCallbacks> = {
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
            onSnapshot: jest.fn(snapshot => {
                harnessLocal.lastSnapshot = snapshot;
            }),
        };

        const deps: HybridEngineDeps = {
            generation: 1,
            signal: abort.signal,
            isRunActive: () => harnessLocal.running,
            getConfig: () => harnessLocal.config,
            getSession: () => harnessLocal.session,
            commitSession: next => {
                Object.assign(harnessLocal.session, next);
            },
            getBalance: () => 1000,
            getCurrency: () => 'USD',
            getTickWindow: () => 1000,
            getEligibleMarkets: () => harnessLocal.markets.map(symbol => ({ symbol, displayName: `Market ${symbol}` })),
            getMarketContractTypes: jest.fn(
                async (symbol: string) => contractTypes[symbol] ?? ['DIGITDIFF', 'DIGITOVER', 'DIGITUNDER']
            ),
            subscribeMarket: jest.fn((symbol: string, _count: number, onEvent: (event: HybridMarketEvent) => void) => {
                handlers.set(symbol, onEvent);
                // Immediate seed with the market's own fixture window.
                const seed = seedBySymbol[symbol] ?? DIFFERS_A_SEED;
                onEvent({ type: 'seed', digits: seed, observedAt: Date.now() });
                return () => handlers.delete(symbol);
            }),
            fetchRecentDigits: jest.fn(async () => []),
            calculateStake: calculateNextStake,
            processResult: processTradeResult,
            evaluateStops: evaluateSessionRiskStops,
            isPurchaseBlocked,
            purchase: jest.fn(async (params: HybridPurchaseParams, control?: HybridPurchaseControl) => {
                purchaseControls.push(control);
                if (purchaseError) {
                    return { contract_id: '', buy_price: 0, payout: 0, balance_after: 0, error: purchaseError };
                }
                purchases.push(params);
                return {
                    contract_id: `C${purchases.length}`,
                    buy_price: params.stake,
                    payout: params.stake * 2,
                    balance_after: 1000 - params.stake,
                    buy_time: 1700000000,
                    transaction_ids: { buy: purchases.length },
                };
            }),
            waitForRetry: jest.fn(async () => true),
            shouldRetryPurchase: shouldRetryPurchaseAttempt,
            computeExpiry: () => null,
            subscribeSettlement: jest.fn(
                (
                    contractId: string,
                    onSettled: (profit: number, data: Record<string, unknown> | null) => void,
                    pollInterval?: number,
                    _onLiveUpdate?: unknown,
                    expectedSettleEpoch?: number | null,
                    options?: Record<string, unknown>
                ) => {
                    settlements.push({ contractId, onSettled });
                    settlementSubscriptions.push({ contractId, pollInterval, expectedSettleEpoch, options });
                    return { unsubscribe: () => undefined };
                }
            ),
        };

        const seedBySymbol: Record<string, number[]> = {};

        const flush = async () => {
            for (let index = 0; index < 200; index += 1) await Promise.resolve();
        };

        const harnessLocal = {
            controller: null as unknown as HybridController,
            deps,
            callbacks,
            get config() {
                return config;
            },
            patchConfig: (patch: Partial<ContractTypeConfig>) => {
                Object.assign(config, patch);
            },
            get session() {
                return session;
            },
            set session(next: SessionState) {
                Object.assign(session, next);
            },
            markets: marketList,
            marketsSeed: seedBySymbol as Record<string, number[]>,
            patchContractTypes: (map: Record<string, string[]>) => {
                contractTypes = { ...contractTypes, ...map };
            },
            running: true,
            settlements,
            purchases,
            purchaseControls,
            settlementSubscriptions,
            set purchaseError(next: string | null) {
                purchaseError = next;
            },
            emitTick: (symbol: string, digit: number) => {
                const seq = (feedSeq.get(symbol) ?? 0) + 1;
                feedSeq.set(symbol, seq);
                handlers.get(symbol)?.({ type: 'tick', digit, tickId: seq, observedAt: Date.now() });
            },
            reseed: (symbol: string, digits: number[]) => {
                handlers.get(symbol)?.({ type: 'seed', digits, observedAt: Date.now() });
            },
            lastSnapshot: null as HybridControllerSnapshot | null,
            flush,
            settleLast: async (profit: number) => {
                const entry = settlements[settlements.length - 1];
                expect(entry).toBeTruthy();
                entry.onSettled(profit, { contract_id: entry.contractId, profit, is_sold: 1, status: 'sold' });
                await flush();
            },
            waitForPurchases: async (count: number, capMs = 8000) => {
                const deadline = Date.now() + capMs;
                while (Date.now() < deadline && purchases.length < count) {
                    await new Promise(resolve => setTimeout(resolve, 25));
                }
                await flush();
            },
            waitForCondition: async (predicate: () => boolean, capMs = 8000) => {
                const deadline = Date.now() + capMs;
                while (Date.now() < deadline && !predicate()) {
                    await new Promise(resolve => setTimeout(resolve, 25));
                }
                await flush();
            },
        };
        const controller = createHybridAutomationController(deps, callbacks);
        harnessLocal.controller = controller;
        harness = harnessLocal as unknown as typeof harness;
        return harness;
    };

    let local: ReturnType<typeof buildHarness>;

    beforeEach(() => {
        local = buildHarness();
        local.controller.start();
        // Let the first scan pass subscribe every eligible market.
        // eslint-disable-next-line no-void
    });

    afterEach(() => {
        try {
            local?.controller.destroy();
        } catch {
            /* already destroyed */
        }
    });

    const fireDiffersSignal = (symbol: string): void => {
        local.emitTick(symbol, DIFFERS_SIGNAL_TICKS[0]);
        local.emitTick(symbol, DIFFERS_SIGNAL_TICKS[1]);
    };

    const fireRecoveryOverSignal = (symbol: string): void => {
        for (const digit of RECOVERY_OVER_TICKS) local.emitTick(symbol, digit);
    };

    const fireRecoveryUnderSignal = (symbol: string): void => {
        for (const digit of RECOVERY_UNDER_TICKS) local.emitTick(symbol, digit);
    };

    it('purchases a signal-qualified DIGITDIFF on the least digit and returns to Scanning Differs after a win', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        expect(local.purchases).toHaveLength(1);
        expect(local.purchases[0]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITDIFF',
            barrier: 0, // the captured least-appearing digit
            currency: 'USD',
            duration: 1,
            durationUnit: 't',
        });
        expect(local.callbacks.journalPurchase).toHaveBeenCalledTimes(1);
        // Settlement WIN → back to Differs scanning.
        await local.settleLast(2);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        expect(local.lastSnapshot?.excludedMarket).toBe('R_10');
        expect(local.callbacks.journalResult).toHaveBeenCalledWith(2);
        expect(local.callbacks.publishSettledContract).toHaveBeenCalledTimes(1);
    });

    it('a Differs LOSS enters Scanning Recovery and purchases DIGITOVER 2 on a different market (blueprint §6)', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(-1);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
        // Recovery Over on R_20 (a DIFFERENT market).
        fireRecoveryOverSignal('R_20');
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({
            symbol: 'R_20',
            contractType: 'DIGITOVER',
            barrier: 2,
        });
    });

    it('Manual/1: each settled recovery trade completes the single attempt and returns to Scanning Differs — win or loss (recovery spec §2)', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(-1);
        fireRecoveryOverSignal('R_20');
        await local.waitForPurchases(2);
        // The recovery trade loses → the one configured attempt is
        // COMPLETE: Differs resumes (recovery spec §2.6-7).
        await local.settleLast(-2);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        expect(local.lastSnapshot?.recovery).toBeNull();
        // A second loss re-enters recovery; a recovery WIN likewise
        // completes the attempt → Under 8 (the configured default).
        fireDiffersSignal('R_30');
        await local.waitForPurchases(3);
        await local.settleLast(-3);
        fireRecoveryUnderSignal('R_10');
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({
            symbol: 'R_10',
            contractType: 'DIGITUNDER',
            barrier: 8,
        });
        await local.settleLast(3);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
    });

    it('never trades the same market twice in a row — excluded-market signals are dropped, never forced', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(-1);
        // R_10 fires again immediately — it MUST be skipped (rotation).
        fireDiffersSignal('R_10');
        // Meanwhile R_20 qualifies with a recovery signal.
        fireRecoveryOverSignal('R_20');
        await local.waitForPurchases(2);
        expect(local.purchases[1].symbol).toBe('R_20');
        // No purchase ever went back to R_10.
        expect(local.purchases.filter(trade => trade.symbol === 'R_10')).toHaveLength(1);
    });

    it('a Differs WIN resumes scanning on ANOTHER market (rotation across wins too)', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(1);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        // R_10 fires a fresh differs signal right after its win — skipped.
        fireDiffersSignal('R_10');
        fireDiffersSignal('R_20');
        await local.waitForPurchases(2);
        expect(local.purchases[1].symbol).toBe('R_20');
        expect(local.purchases[1].contractType).toBe('DIGITDIFF');
    });

    it('executes exactly ONE purchase when several markets signal simultaneously (ranked, deduped)', async () => {
        // R_10 gets a B-pattern arm through a reseeded window; R_20 gets A.
        local.reseed('R_10', [
            ...Array(30).fill(1),
            ...Array(30).fill(2),
            ...Array(30).fill(3),
            ...Array(5).fill(0),
            ...Array(19).fill(4),
            ...Array(19).fill(5),
            ...Array(19).fill(6),
            ...Array(19).fill(7),
            ...Array(19).fill(8),
            ...Array(19).fill(9),
        ]);
        fireDiffersSignal('R_10'); // B on R_10
        fireDiffersSignal('R_20'); // A on R_20
        await local.waitForPurchases(1);
        expect(local.purchases).toHaveLength(1);
        // The strongest pattern (B) wins the ranking.
        expect(local.purchases[0].symbol).toBe('R_10');
        expect(local.purchases[0].barrier).toBe(0);
        // Settle the winner; the runner-up signal does not replay later.
        await local.settleLast(1);
        await local.waitForCondition(() => local.lastSnapshot?.phase === 'SCANNING_DIFFERS');
        await new Promise(resolve => setTimeout(resolve, 400));
        expect(local.purchases).toHaveLength(1);
    });

    it('never purchases without a real breakout — appearance alone does nothing', async () => {
        // Ticks that never equal the least digit: no arm, no signal.
        local.emitTick('R_10', 3);
        local.emitTick('R_10', 5);
        await new Promise(resolve => setTimeout(resolve, 600));
        expect(local.purchases).toHaveLength(0);
        // The least digit appears → the tracker ARMS, but no breakout
        // has followed yet → still no purchase (blueprint §10.6).
        local.emitTick('R_10', 0);
        await new Promise(resolve => setTimeout(resolve, 600));
        expect(local.purchases).toHaveLength(0);
    });

    it('runs Martingale continuously across stages through the shared engine', async () => {
        const baseStake = local.session.currentStake;
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        expect(local.purchases[0].stake).toBeCloseTo(baseStake, 8);
        await local.settleLast(-1);
        // Martingale DOUBLED the stake for the next (recovery) trade.
        fireRecoveryOverSignal('R_20');
        await local.waitForPurchases(2);
        expect(local.purchases[1].stake).toBeCloseTo(baseStake * 2, 8);
        // A recovery WIN resets the progression.
        await local.settleLast(baseStake * 2);
        fireDiffersSignal('R_30');
        await local.waitForPurchases(3);
        expect(local.purchases[2].stake).toBeCloseTo(baseStake, 8);
    });

    it('stops through the shared risk engine when the stop-loss is reached', async () => {
        local.patchConfig({ stopLoss: 0.5 });
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        // A loss past the configured stop → processTradeResult shouldStop.
        await local.settleLast(-5);
        expect(local.callbacks.requestStop).toHaveBeenCalled();
        expect(local.lastSnapshot?.running).toBe(false);
    });

    it('skips markets that do not support the needed contract type', async () => {
        // Contract support is discovered at feed subscription (pre-warmed
        // for the latency optimization), so the restricted capability set
        // is applied on a FRESH harness BEFORE the controller subscribes
        // its markets — mirroring how the broker's capabilities are known
        // up front in production.
        local.controller.destroy();
        local = buildHarness();
        local.patchContractTypes({ R_10: ['DIGITOVER', 'DIGITUNDER'] }); // no DIGITDIFF
        local.controller.start();
        await local.flush();
        fireDiffersSignal('R_10');
        await new Promise(resolve => setTimeout(resolve, 600));
        expect(local.purchases).toHaveLength(0);
        // The same signal on a supporting market executes.
        fireDiffersSignal('R_20');
        await local.waitForPurchases(1);
        expect(local.purchases[0].symbol).toBe('R_20');
    });

    it('a changed prediction retunes DETECTION and the purchase barrier together (prediction settings §5)', async () => {
        // Enter recovery first (a confirmed differs loss).
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(-1);
        // The user's Under prediction is now 6: streak digits become
        // 7–9, breakout digits 1–5, and the PURCHASE is DIGITUNDER 6 —
        // detection and barrier adapt together, with no stale signal
        // from the previous ranges.
        local.patchConfig({ hybridUnderBarrier: 6 });
        // 7,7,7 build a streak under the NEW ranges (7,8,9 are strictly
        // above 6); 2 is a valid breakout (1–5, never 0).
        for (const digit of [7, 7, 7, 2]) local.emitTick('R_20', digit);
        await local.waitForPurchases(2);
        expect(local.purchases[1]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 6 });
        // Under the Manual/1 default the recovery LOSS completes the
        // single attempt and Differs resumes (recovery spec §2) —
        // re-enter recovery to keep probing the retuned ranges.
        await local.settleLast(-2);
        expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        fireDiffersSignal('R_10');
        await local.waitForPurchases(3);
        await local.settleLast(-3);
        // Another recovery signal under the NEW ranges on a fresh,
        // non-excluded market: 9,9,9 build the streak (strictly above
        // 6), 2 breaks out into 1–5.
        for (const digit of [9, 9, 9, 2]) local.emitTick('R_30', digit);
        await local.waitForPurchases(4);
        expect(local.purchases[3]).toMatchObject({ contractType: 'DIGITUNDER', barrier: 6 });
        // An OLD-range sequence (9,9 then 7) now does NOT fire: 7 is a
        // streak digit under the new ranges (strictly above 6), so it
        // CONTINUES the streak instead of completing a breakout.
        await local.settleLast(-4); // the single Manual attempt completes → Differs
        // The UNDER trade shifted R_20's own distribution (2 joined the
        // top three) — a reconnect-style reseed restores the canonical
        // window so the differs arm can fire again.
        local.reseed('R_20', DIFFERS_A_SEED);
        fireDiffersSignal('R_20');
        await local.waitForPurchases(5);
        await local.settleLast(-5); // → Scanning Recovery
        for (const digit of [9, 9, 9, 7]) local.emitTick('R_10', digit);
        await new Promise(resolve => setTimeout(resolve, 600));
        expect(local.purchases).toHaveLength(5); // no 6th purchase — 7 is streak-side now
    });

    it('keeps ONE live execution: no second purchase before the open contract settles', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        // More signals arrive while the first contract is open.
        fireDiffersSignal('R_20');
        await new Promise(resolve => setTimeout(resolve, 500));
        expect(local.purchases).toHaveLength(1);
        // Settlement releases the lane; the queued signal was dropped
        // (stale breakout — never replayed).
        await local.settleLast(1);
        await new Promise(resolve => setTimeout(resolve, 500));
        expect(local.purchases).toHaveLength(1);
        expect(local.callbacks.setPurchaseInFlight).toHaveBeenCalledWith(true);
        expect(local.callbacks.setPurchaseInFlight).toHaveBeenLastCalledWith(false);
    });

    it('a reconnect-style reseed never replays stale signals (seed ticks emit nothing)', async () => {
        fireDiffersSignal('R_10');
        await local.waitForPurchases(1);
        await local.settleLast(1);
        // Full reseed (a reconnect rebuild) on R_20 — the seed's ticks
        // must NOT fire executable signals.
        local.reseed('R_20', [...DIFFERS_A_SEED, 0, 5]);
        await new Promise(resolve => setTimeout(resolve, 600));
        expect(local.purchases).toHaveLength(1);
    });

    it('reports the run-state labels and honest waiting reasons in the snapshot', async () => {
        await local.waitForCondition(() => local.lastSnapshot !== null);
        expect(local.lastSnapshot?.runState).toBe('Scanning Differs');
        expect(local.lastSnapshot?.eligibleCount).toBe(3);
        expect(local.lastSnapshot?.reason).toBeTruthy();
    });

    it('stops cleanly on destroy and never purchases afterwards', async () => {
        local.controller.destroy();
        fireDiffersSignal('R_10');
        await new Promise(resolve => setTimeout(resolve, 500));
        expect(local.purchases).toHaveLength(0);
        expect(local.lastSnapshot?.running).toBe(false);
    });

    describe('Execution & settlement latency (latency-optimization spec §2–§5)', () => {
        beforeEach(() => {
            resetHybridLatencySamples();
        });

        it('purchases submit through the standard tool’s hot-proposal mechanism (spec §1/§2)', async () => {
            local.emitTick('R_10', 0);
            local.emitTick('R_10', 5);
            await local.waitForPurchases(1);
            // The purchase control carries useHotProposal: true — the buy
            // consumes the pre-warmed subscribed proposal (re-primed after
            // every accepted buy) instead of a fresh proposal round trip.
            expect(local.purchaseControls[0]?.useHotProposal).toBe(true);
            expect(typeof local.purchaseControls[0]?.shouldContinue).toBe('function');
        });

        it('settlement subscribes with the standard tool’s transport tuning (spec §3)', async () => {
            const computeExpiry = jest.spyOn(local.deps, 'computeExpiry').mockReturnValue(1_700_000_100);
            local.emitTick('R_10', 0);
            local.emitTick('R_10', 5);
            await local.waitForPurchases(1);
            const subscription = local.settlementSubscriptions[0];
            expect(subscription).toBeTruthy();
            // Tick contracts poll at the SAME speed-adaptive interval the
            // standard tool uses (push remains the primary transport).
            expect(subscription.pollInterval).toBe(getSettlementPollInterval(local.config.tickSpeed));
            // The expiry anchor arms the transport's accelerated backstop.
            expect(computeExpiry).toHaveBeenCalledWith(1_700_000_000, 1, 't');
            expect(subscription.expectedSettleEpoch).toBe(1_700_000_100);
            // A missed final push is recovered at expiry; completion stays
            // exclusively on real broker data. Expiry completion matches
            // the standard Over/Under contract: settle at the broker's
            // authoritative is_expired push (finite profit) instead of
            // waiting one more poll cycle for the sale ledger — exactly
            // once, guarded by the transport's settled-once flag.
            expect(subscription.options).toMatchObject({ refreshOnExpiry: true, completeOnExpiry: true });
        });

        it('transitions signal→request→accepted→subscribed→settled→next WITHOUT artificial waits, and records the stages (spec §4/§5)', async () => {
            local.emitTick('R_10', 0);
            local.emitTick('R_10', 5);
            // Microtask-bounded wait — NO timer advance between signal and
            // purchase request proves there is no artificial delay.
            await local.waitForPurchases(1, 2000);
            expect(local.purchases.length).toBe(1);
            // Settlement processed → the next purchase request begins on a
            // fresh signal with no timers advanced beyond the polls.
            await local.settleLast(10);
            local.emitTick('R_20', 0);
            local.emitTick('R_20', 5);
            await local.waitForPurchases(2, 2000);
            expect(local.purchases.length).toBe(2);

            // One BUFFERED sample so far — the recorder finalizes a sample
            // when its settlement is processed (trade 2 is still open).
            const samples = getHybridLatencySamples();
            expect(samples.length).toBe(1);
            const first = samples[0];
            expect(first.symbol).toBe('R_10');
            expect(first.contractType).toBe('DIGITDIFF');
            // Every stage was measured; the application-controlled hops
            // are immediate in the simulated environment.
            expect(first.signalToRequestMs).not.toBeNull();
            expect(first.requestToAcceptedMs).not.toBeNull();
            expect(first.acceptedToSubscribedMs).not.toBeNull();
            expect(first.acceptedToSubscribedMs!).toBeLessThan(50);
            expect(first.settledToLocalMs).not.toBeNull();
            expect(first.settledToLocalMs!).toBeLessThan(50);
            // The processed settlement linked to the NEXT purchase request
            // (R_20's buy consumed the previous trace's settle anchor).
            expect(first.settledToNextRequestMs).not.toBeNull();
            expect(first.settledToNextRequestMs!).toBeLessThan(250);
            // No duplicate purchases: each contract settled exactly once.
            expect(new Set(local.settlements.map(entry => entry.contractId)).size).toBe(local.settlements.length);
        });

        it('pre-warms the contract-support cache at feed subscription so the signal path never blocks on a lookup (spec §2)', async () => {
            const lookup = local.deps.getMarketContractTypes as unknown as jest.Mock;
            const warmedAt = lookup.mock.calls.length;
            // Warm-up happened PROACTIVELY at subscribe (before any signal).
            expect(warmedAt).toBeGreaterThanOrEqual(3);
            local.emitTick('R_10', 0);
            local.emitTick('R_10', 5);
            await local.waitForPurchases(1);
            // The signal→purchase path hit the cache — no fresh network
            // lookup was needed between the signal and the buy.
            expect(lookup.mock.calls.length).toBe(warmedAt);
        });
    });

    describe('Configured Over/Under entry thresholds (prediction settings §3/§4/§6)', () => {
        /** Enter SCANNING_RECOVERY via a confirmed differs loss. */
        const enterRecovery = async (): Promise<number> => {
            const before = local.purchases.length;
            fireDiffersSignal('R_10');
            await local.waitForPurchases(before + 1);
            await local.settleLast(-1);
            return local.purchases.length;
        };

        it('modified OVER settings drive the entry: prediction 3 / minimum 4 → DIGITOVER 3 after four lows + breakout (§3)', async () => {
            const before = await enterRecovery();
            // R_10 settled (rotation excludes it) — R_20 qualifies the recovery.
            local.patchConfig({ hybridOverBarrier: 3, hybridOverMinDigits: 4 });
            const subscriptionsBefore = (local.deps.subscribeMarket as jest.Mock).mock.calls.length;
            // 1, 2, 0, 2 = four consecutive digits strictly below 3; 6
            // breaks out strictly above 3 (never 9).
            for (const digit of [1, 2, 0, 2]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 6);
            await local.waitForPurchases(before + 1);
            expect(local.purchases[before]).toMatchObject({
                symbol: 'R_20',
                contractType: 'DIGITOVER',
                barrier: 3,
            });
            // The settings change did NOT touch subscriptions.
            expect((local.deps.subscribeMarket as jest.Mock).mock.calls.length).toBe(subscriptionsBefore);
        });

        it('modified UNDER settings drive the entry: prediction 7 / minimum 3 → DIGITUNDER 7 after three highs + breakout (§4)', async () => {
            const before = await enterRecovery();
            local.patchConfig({ hybridUnderBarrier: 7, hybridUnderMinDigits: 3 });
            // 8, 9, 9 = three consecutive digits strictly above 7; 5
            // breaks out strictly below 7 (never 0).
            for (const digit of [8, 9, 9]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 5);
            await local.waitForPurchases(before + 1);
            expect(local.purchases[before]).toMatchObject({
                symbol: 'R_20',
                contractType: 'DIGITUNDER',
                barrier: 7,
            });
        });

        it('shorter streaks under the configured minimum NEVER execute (§3/§4)', async () => {
            const before = await enterRecovery();
            local.patchConfig({ hybridOverBarrier: 3, hybridOverMinDigits: 4 });
            // Only three lows then a breakout — below the minimum of 4.
            for (const digit of [1, 2, 0]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 6);
            await new Promise(resolve => setTimeout(resolve, 600));
            expect(local.purchases.length).toBe(before);
        });

        it('a settings change invalidates an incompatible PENDING signal without disturbing subscriptions (§6)', async () => {
            const before = await enterRecovery();
            local.patchConfig({ hybridOverBarrier: 2, hybridOverMinDigits: 3 });
            // The breakout queues a signal armed with the CURRENT
            // threshold (3); the settings change lands BEFORE the loop
            // consumes it.
            for (const digit of [0, 0, 0]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 4); // signal queued (streakLength 3, minDigits 3)
            local.patchConfig({ hybridOverMinDigits: 4 }); // pending signal now incompatible
            await new Promise(resolve => setTimeout(resolve, 600));
            expect(local.purchases.length).toBe(before);
            // The NEXT qualifying signal under the NEW threshold executes
            // promptly — no stuck execution state (§6.5). A fresh market:
            // real feeds never replay tick ids (the engine dedupes by
            // tick id), so the follow-up signal uses R_30.
            // Barrier 2's streak digits are STRICTLY BELOW 2 (0 and 1):
            // 0, 1, 0, 1 = four consecutive lows, then 4 breaks out into
            // 3–8.
            for (const digit of [0, 1, 0, 1]) local.emitTick('R_30', digit);
            local.emitTick('R_30', 4);
            await local.waitForPurchases(before + 1);
            expect(local.purchases[before]).toMatchObject({
                symbol: 'R_30',
                contractType: 'DIGITOVER',
                barrier: 2,
            });
        });

        it('Differs signals are untouched by the minimum-digit thresholds (§5)', async () => {
            const before = local.purchases.length;
            local.patchConfig({ hybridOverMinDigits: 6, hybridUnderMinDigits: 7 });
            fireDiffersSignal('R_10');
            await local.waitForPurchases(before + 1);
            expect(local.purchases[before]).toMatchObject({ symbol: 'R_10', contractType: 'DIGITDIFF' });
        });
    });

    describe('Recovery modes — Manual attempts & Full cumulative P/L (recovery spec §2/§3)', () => {
        /** Enter SCANNING_RECOVERY via a confirmed differs loss (same
         * helper shape as the threshold suite). */
        const enterRecovery = async (): Promise<number> => {
            const before = local.purchases.length;
            fireDiffersSignal('R_10');
            await local.waitForPurchases(before + 1);
            await local.settleLast(-1);
            return local.purchases.length;
        };
        /** Settle ONE recovery trade on a specific market (rotation
         * excludes the settled market, so calls alternate symbols). */
        const settleOneRecovery = async (symbol: string, profit: number): Promise<void> => {
            const before = local.purchases.length;
            for (const digit of [0, 0, 0]) local.emitTick(symbol, digit);
            local.emitTick(symbol, 7);
            await local.waitForPurchases(before + 1);
            await local.settleLast(profit);
        };

        it('defaults to Manual / 1 attempt; one settled recovery trade returns to Differs (win or loss)', async () => {
            const cfg = local.deps.getConfig() as { hybridRecoveryMode?: string; hybridRecoveryAttempts?: number };
            expect(cfg.hybridRecoveryMode ?? 'manual').toBe('manual');
            expect(cfg.hybridRecoveryAttempts ?? 1).toBe(1);
            const before = await enterRecovery();
            expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
            await settleOneRecovery('R_20', 2);
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
            expect(local.purchases.length).toBe(before + 1);
        }, 15000);

        it('Manual 1 with a recovery LOSS: the single attempt completes and Differs resumes (§2.6-7)', async () => {
            await enterRecovery();
            await settleOneRecovery('R_20', -2);
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        }, 15000);

        it('Manual 2: two qualifying, purchased, settled recovery trades — no early exit after a winning first trade', async () => {
            local.patchConfig({ hybridRecoveryAttempts: 2 });
            await enterRecovery();
            await settleOneRecovery('R_20', 2);
            expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
            expect(local.lastSnapshot?.recovery).toMatchObject({
                mode: 'manual',
                attemptsCompleted: 1,
                attemptsTotal: 2,
            });
            await settleOneRecovery('R_30', -2);
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
            expect(local.lastSnapshot?.recovery).toBeNull();
        }, 15000);

        it('Manual 5 completes five settled recovery trades even when every one WINS (§10.4/§10.5)', async () => {
            local.patchConfig({ hybridRecoveryAttempts: 5 });
            await enterRecovery();
            const rotation = ['R_20', 'R_30', 'R_10', 'R_20', 'R_30'];
            for (let index = 0; index < 5; index += 1) {
                await settleOneRecovery(rotation[index], 2);
                if (index < 4) expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
            }
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        }, 25000);

        it('Full Recovery includes the trigger loss, continues while negative, stops at exactly break-even', async () => {
            local.patchConfig({ hybridRecoveryMode: 'full' });
            await enterRecovery(); // harness settles the differs loss at −1
            expect(local.lastSnapshot?.recovery).toMatchObject({ mode: 'full', attemptsCompleted: 0, cycleNetPl: -1 });
            await settleOneRecovery('R_20', 0.5); // −0.5 → continue
            expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
            expect(local.lastSnapshot?.recovery?.cycleNetPl).toBeCloseTo(-0.5, 10);
            await settleOneRecovery('R_30', 0.5); // 0.00 → break-even → return
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
            expect(local.lastSnapshot?.recovery).toBeNull();
        }, 20000);

        it('Full Recovery stops when cumulative P/L becomes positive (§10.9)', async () => {
            local.patchConfig({ hybridRecoveryMode: 'full' });
            await enterRecovery(); // −1
            await settleOneRecovery('R_20', 0.3); // −0.7 → continue
            await settleOneRecovery('R_30', 1.2); // +0.5 → return
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
        }, 20000);

        it('settings changed mid-cycle never corrupt the active cycle — mode + limit are captured at initialization (§4.11)', async () => {
            await enterRecovery(); // captured with the DEFAULTS: manual / 1
            local.patchConfig({ hybridRecoveryMode: 'full', hybridRecoveryAttempts: 5 });
            await settleOneRecovery('R_20', -2); // settles under the FROZEN manual/1 cycle
            expect(local.lastSnapshot?.phase).toBe('SCANNING_DIFFERS');
            expect(local.lastSnapshot?.recovery).toBeNull();
        }, 15000);

        it('unpurchased signals and rejected purchases never count as attempts (§10.11)', async () => {
            local.patchConfig({ hybridRecoveryAttempts: 2 });
            const before = await enterRecovery();
            // A sub-minimum streak + breakout fires NO recovery signal:
            // no purchase, no settlement, no attempt counted.
            for (const digit of [0, 0]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 7);
            await new Promise(resolve => setTimeout(resolve, 600));
            expect(local.purchases.length).toBe(before);
            // A rejected (non-definitive) purchase: retried, fails, NO
            // settlement → the attempt is not counted and recovery
            // keeps scanning.
            local.purchaseError = 'Rate limit exceeded';
            for (const digit of [0, 0, 0]) local.emitTick('R_20', digit);
            local.emitTick('R_20', 7);
            await new Promise(resolve => setTimeout(resolve, 4000));
            expect(local.purchases.length).toBe(before);
            expect(local.lastSnapshot?.recovery).toMatchObject({ attemptsCompleted: 0, attemptsTotal: 2 });
            // The error clears → the next qualifying signal purchases
            // and settles → attempt 1/2.
            local.purchaseError = null;
            for (const digit of [0, 0, 0]) local.emitTick('R_30', digit);
            local.emitTick('R_30', 7);
            await local.waitForPurchases(before + 1);
            // Only an AUTHORITATIVE settlement counts — settle the
            // freshly purchased recovery trade, then assert the count.
            await local.settleLast(1);
            expect(local.lastSnapshot?.recovery).toMatchObject({ attemptsCompleted: 1, attemptsTotal: 2 });
            expect(local.lastSnapshot?.phase).toBe('SCANNING_RECOVERY');
        }, 30000);
    });
});

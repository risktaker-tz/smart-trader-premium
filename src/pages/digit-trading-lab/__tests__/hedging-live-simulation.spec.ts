/**
 * The harness requires Node built-ins (ws transport, path) directly —
 * jest's module graph cannot express the browser-stub bypass.
 */
/* eslint-disable @typescript-eslint/no-require-imports */
/**
 * ════════════════════════════════════════════════════════════════════════
 * LIVE HEDGING SIMULATION — real code, real transport, simulated broker.
 * ════════════════════════════════════════════════════════════════════════
 *
 * Unlike every other suite in this repo (which stub `api_base.api` with
 * hand-crafted fakes), this harness runs the REAL production stack
 * end-to-end:
 *
 *   REAL  purchaseDigitContractsBatch   (engine — batch proposals + buys)
 *   REAL  subscribeToContractSettlement (engine — push + poll + revival)
 *   REAL  DerivV1CompatibilityClient    (the transport production uses)
 *   REAL  websockets                    (ws client ↔ ws server, real I/O)
 *   SIM   Deriv broker protocol         (V3 wire contract, faithful shapes)
 *
 * The lab's Rise+Fall / Even+Odd hedge blocks are mirrored line-for-line
 * (retry policy, leg filters, per-leg settlement subscriptions, combined
 * finish condition, decision matrix) so a failure here is a failure the
 * user would see live.
 *
 * Scenarios reproduce every real-world condition suspected of stranding
 * purchased hedge legs:
 *   1. happy path — both legs settle via push
 *   2. buy_time straddle across a second boundary (one batch / every batch)
 *      — purchased legs are NEVER orphaned: they settle and are recorded
 *   3. duplicate subscribe → AlreadySubscribed (real broker behavior)
 *   4. one-off polls error forever → revival must carry the settlement
 *   5. push stalls after the snapshot → polls must carry the settlement
 *   6. socket dropped mid-contract → revival + re-subscribe must settle
 *   7. Even + Odd parity hedge end-to-end
 *   8. outage with the contract genuinely open → no outcome is fabricated
 */
// This broker simulation exercises non-sharing purchases, never HTTP copy APIs.
jest.mock('@/services/copy-purchase-router', () => ({ createCopyPurchaseRouter: () => null }));
jest.mock('@/external/bot-skeleton/services/api/deriv-api-config', () => ({
    ...jest.requireActual('@/external/bot-skeleton/services/api/deriv-api-config'),
    getDerivAppIds: () => ['sim-app'],
}));
jest.mock('@/external/bot-skeleton/services/api/api-base', () => {
    const state: any = { api: null, onInit: null };
    const api_base: any = {
        get api() {
            return state.api;
        },
        set api(value: any) {
            state.api = value;
        },
        active_symbols: [{ symbol: 'R_100', display_name: 'Volatility 100 Index' }],
        has_active_symbols: true,
        init: async (force: boolean) => {
            if (state.onInit) await state.onInit(force);
        },
    };
    (globalThis as any).__simApiBaseState = state;
    return { api_base };
});

import { DerivSimulator } from '../testing/deriv-simulator';

const simLogs: string[] = [];
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sim: any = new DerivSimulator({
    logger: (line: string) => {
        simLogs.push(line);
        if (simLogs.length > 400) simLogs.shift();
    },
});

const WINNERS: Record<string, 'win' | 'lose'> = {
    CALL: 'win',
    PUT: 'lose',
    DIGITEVEN: 'win',
    DIGITODD: 'lose',
};

type AnyRecord = Record<string, any>;

let compatClientCtor: any = null;
// Every settlement subscription created by the harness — swept after each
// scenario so no interval ever leaks between tests.
const activeSubscriptions: Array<() => void> = [];

jest.setTimeout(60000);

beforeAll(async () => {
    // Real networking client (jsdom's WebSocket cannot leave the sandbox).
    // Bare 'ws' resolves to the browser stub under jest+jsdom — load the
    // real client class by absolute file path, same as the simulator does.
    const wsIndex = require('path').join(
        require('path').dirname(require.resolve('ws/package.json')),
        'index.js'
    );
    (globalThis as any).WebSocket = require(wsIndex);
    await sim.start();
    // The compat client reads the endpoint once at module load.
    process.env.DERIV_PUBLIC_WS_URL = sim.getUrl();
    const compatModule = await import('@/external/bot-skeleton/services/api/deriv-api-compat');
    compatClientCtor = compatModule.default;
});

afterAll(async () => {
    await sim.stop();
});

const makeCompat = async () => {
    const accountId = 'VRTC1';
    const token = 'sim-token';
    const compat = new compatClientCtor({ token, accountId });
    // Let the initial public connection open before switching it to the
    // simulated OTP socket, matching the real client's authorization sequence.
    await compat.ensureOpen();
    compat.fetchJson = async (url: string, request: { method?: string } = {}) => {
        const path = new URL(url).pathname;
        if (request.method === 'GET' && path === '/trading/v1/options/accounts') {
            return { data: [{ loginid: accountId, currency: 'USD', is_virtual: true }] };
        }
        if (request.method === 'POST' && path === `/trading/v1/options/accounts/${accountId}/otp`) {
            return { data: { url: sim.getUrl() } };
        }
        throw new Error('Unexpected simulator authorization request');
    };
    const { error } = await compat.authorize(token);
    if (error) {
        compat.disconnect();
        throw new Error(`Simulator authorization failed: ${error.code}`);
    }
    return compat;
};

/** Fresh engine module (resets module-wide revival rate limiting) + fresh transport. */
const setupSim = async (scenario: AnyRecord = {}) => {
    sim.clearState();
    sim.resetScenario(scenario);
    sim.outcomeScript = (legKey: string) => WINNERS[legKey] || 'lose';
    let engine: AnyRecord = {} as AnyRecord;
    await jest.isolateModulesAsync(async () => {
        engine = await import('../digit-trading-engine');
    });
    const state = (globalThis as any).__simApiBaseState;
    // Faithful api_base.init(true): tear down the old instance, create a new one.
    state.onInit = async () => {
        try {
            state.api?.disconnect?.();
        } catch {
            /* already gone */
        }
        state.api = await makeCompat();
    };
    state.api = await makeCompat();
    return engine;
};

const hedgeConfig: AnyRecord = {
    baseStake: 0.35,
    stakeMode: 'fixed',
    mmType: 'martingale',
    mmParam: 2,
    activationTrigger: 'loss',
    activationCount: 1,
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    tickSpeed: 'medium',
    riseFallHedging: true,
};

const configWith = (overrides: AnyRecord = {}) => ({ ...hedgeConfig, ...overrides });

const waitFor = async (predicate: () => boolean, timeoutMs: number, everyMs = 50) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (predicate()) return true;
        await new Promise(resolve => setTimeout(resolve, everyMs));
    }
    return predicate();
};

/**
 * ONE Rise + Fall hedge cycle, mirroring the lab's block line-for-line:
 * batch purchase with the exact retry policy, the same leg filter, the
 * same per-leg settlement subscriptions (poll cadence, live updates,
 * expiry anchor) and the same both-legs finish condition.
 */
const runRiseFallHedgeCycle = async (engine: AnyRecord, config: AnyRecord, duration = 3, settleWaitMs = 25000) => {
    const trace: string[] = [];
    const result = {
        attempts: [] as string[],
        boughtOnBroker: [] as string[],
        purchasedLegs: [] as AnyRecord[],
        orphanedContractIds: [] as string[],
        settled: {} as Record<string, { profit: number; contract: AnyRecord | null }>,
        liveUpdateCount: 0,
        purchaseFailed: false,
        timingWarning: false,
        revivals: 0,
        trace,
    };

    const state = (globalThis as any).__simApiBaseState;
    state.onInit = async (_force: boolean) => {
        result.revivals += 1;
        trace.push(`revival #${result.revivals}`);
        try {
            state.api?.disconnect?.();
        } catch {
            /* already gone */
        }
        state.api = await makeCompat();
    };

    const legTypes: Array<'CALL' | 'PUT'> = ['CALL', 'PUT'];
    const legs = engine.createRiseFallHedgeLegSessions(config, 10000);
    const balance = 10000;

    // ── Purchase (lab retry policy) ──
    let results: AnyRecord[] = [];
    let lastError = '';
    for (let attempt = 1; attempt <= 5; attempt++) {
        const idsBefore = new Set(sim.contracts.keys());
        results = await engine.purchaseDigitContractsBatch(
            legTypes.map(legType => ({
                symbol: 'R_100',
                currency: 'USD',
                stake: engine.getRiseFallHedgeLegStake(config, legType === 'CALL' ? legs.rise : legs.fall, balance),
                contractType: legType,
                duration,
                durationUnit: 't',
            })),
            { shouldContinue: () => true }
        );
        const boughtThisAttempt = [...sim.contracts.keys()].filter(id => !idsBefore.has(id));
        result.boughtOnBroker.push(...boughtThisAttempt);
        const successCount = results.filter(r => !r.error && r.contract_id).length;
        trace.push(`attempt ${attempt}: success=${successCount} bought=${boughtThisAttempt.length} error=${results[0]?.error || 'none'}`);
        if (!results.every(r => r.error)) break;
        lastError = results[0]?.error || 'Unknown error';
        result.attempts.push(lastError);
        if (attempt === 5) break;
        await new Promise(resolve => setTimeout(resolve, 200 * attempt));
    }

    const hedgeLegs = results
        .map((r, index) => ({ result: r, legType: legTypes[index] }))
        .filter(leg => !leg.result.error && leg.result.contract_id);
    result.purchasedLegs = hedgeLegs;
    const successfulIds = new Set(hedgeLegs.map(leg => String(leg.result.contract_id)));
    result.orphanedContractIds = result.boughtOnBroker.filter(id => !successfulIds.has(id));
    // Lab-faithful timing warning: split buy acknowledgments stop NEW
    // entries — the purchased legs still settle and are recorded.
    if (hedgeLegs.length > 1) {
        const buyTimes = new Set(hedgeLegs.map(leg => leg.result.buy_time).filter(Boolean));
        result.timingWarning = buyTimes.size > 1;
    } else {
        result.timingWarning = false;
    }

    if (!hedgeLegs.length) {
        result.purchaseFailed = true;
        trace.push('purchase failed — the lab would emit an error and stop');
        return result;
    }

    // ── Settlement (lab-faithful) ──
    let bothSettled: () => void = () => undefined;
    const bothSettledPromise = new Promise<void>(resolve => {
        bothSettled = resolve;
    });

    hedgeLegs.forEach(({ result: legResult, legType }) => {
        let unsubscribe: () => void = () => undefined;
        const subscription = engine.subscribeToContractSettlement(
            legResult.contract_id,
            (profit: number, settledContract: AnyRecord | null) => {
                result.settled[legType] = { profit, contract: settledContract };
                trace.push(`settled ${legType} #${legResult.contract_id} profit=${profit}`);
                if (Object.keys(result.settled).length === hedgeLegs.length) bothSettled();
            },
            300,
            () => {
                result.liveUpdateCount += 1;
            },
            legResult.buy_time ? legResult.buy_time + duration : null
        );
        unsubscribe = subscription.unsubscribe;
        activeSubscriptions.push(unsubscribe);
    });

    const settledInTime = await waitFor(
        () => Object.keys(result.settled).length === hedgeLegs.length,
        settleWaitMs
    );
    if (!settledInTime) trace.push('TIMEOUT waiting for both legs to settle');
    void bothSettledPromise;
    return result;
};


describe('live hedging simulation (real engine + real compat transport + simulated broker)', () => {
    beforeEach(() => {
        simLogs.length = 0;
    });

    afterEach(() => {
        // Never leave settlement intervals or sockets running between scenarios.
        activeSubscriptions.splice(0).forEach(unsubscribe => {
            try {
                unsubscribe();
            } catch {
                /* ignore */
            }
        });
        const state = (globalThis as any).__simApiBaseState;
        try {
            state?.api?.disconnect?.();
        } catch {
            /* ignore */
        }
        if (state) state.api = null;
    });

    // Print the wire-level trace for any failing scenario.
    const expectWithTrace = (condition: boolean, result: AnyRecord, assertion: () => void) => {
        if (!condition) {
            // eslint-disable-next-line no-console
            console.log(`TRACE: ${JSON.stringify(result.trace, null, 1)}`);
            // eslint-disable-next-line no-console
            console.log(`SIM LOGS: ${simLogs.join(' | ')}`);
        }
        assertion();
    };
    void expectWithTrace;

    it('1. happy path — both hedge legs settle via push and the combined decision advances money management', async () => {
        const engine = await setupSim();
        const config = configWith();
        const result = await runRiseFallHedgeCycle(engine, config);

        expect(result.purchaseFailed).toBe(false);
        expect(result.purchasedLegs).toHaveLength(2);
        expect(result.orphanedContractIds).toHaveLength(0);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);

        const callProfit = result.settled.CALL.profit;
        const putProfit = result.settled.PUT.profit;
        expect(callProfit).toBeCloseTo(0.6825 - 0.35, 2); // stake 0.35, payout ×1.95
        expect(putProfit).toBeCloseTo(-0.35, 2);
        expect(result.liveUpdateCount).toBeGreaterThan(0);

        // Combined P&L is negative → the losing leg advances, the winner resets.
        const decision = engine.processRiseFallHedgeResult(
            callProfit,
            putProfit,
            config,
            engine.createRiseFallHedgeLegSessions(config, 10000),
            10000
        );
        expect(decision.combinedPnl).toBeLessThan(0);
        expect(decision.riseSession.currentStake).toBeCloseTo(0.35, 2);
        expect(decision.fallSession.currentStake).toBeCloseTo(0.7, 2);
    });

    it('2a. one batch straddles a second boundary — no orphaning: both real legs settle and are recorded', async () => {
        const engine = await setupSim({ straddleBuyCount: 2 });
        const result = await runRiseFallHedgeCycle(engine, configWith());

        // The mismatched-entry legs are returned as the REAL purchases they
        // are — never rewritten into errors, never retried over.
        expect(result.purchaseFailed).toBe(false);
        expect(result.orphanedContractIds).toHaveLength(0);
        expect(result.boughtOnBroker).toHaveLength(2);
        expect(result.timingWarning).toBe(true); // lab stops NEW entries
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
        expect(result.settled.CALL.profit).toBeCloseTo(0.6825 - 0.35, 2);
        expect(result.settled.PUT.profit).toBeCloseTo(-0.35, 2);
    });

    it('2b. every batch straddles (worst case) — exactly 2 real contracts bought, both settle, nothing orphaned', async () => {
        const engine = await setupSim({ straddleBuyCount: Infinity });
        const result = await runRiseFallHedgeCycle(engine, configWith());

        // The old behavior retried five times and orphaned ten real
        // contracts. Now the FIRST batch's legs are final: no retry buys,
        // full settlement, full recording.
        expect(result.purchaseFailed).toBe(false);
        expect(result.boughtOnBroker).toHaveLength(2);
        expect(result.orphanedContractIds).toHaveLength(0);
        expect(result.timingWarning).toBe(true);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
    });

    it('3. duplicate subscribe → AlreadySubscribed — settlement still lands via push', async () => {
        const engine = await setupSim({ duplicateSubscribeErrors: true });
        const result = await runRiseFallHedgeCycle(engine, configWith());

        expect(result.purchaseFailed).toBe(false);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
        expect(result.revivals).toBe(0);
    });

    it('4. one-off polls fail with a transport error — revival re-binds push and the settlement still lands', async () => {
        const engine = await setupSim({ oneOffPollsError: true });
        // 8-tick contract lives 2 s — long enough for 3 failed polls
        // (~0.9 s) to force the revival BEFORE the settlement lands.
        const result = await runRiseFallHedgeCycle(engine, configWith(), 8);

        if (result.revivals < 1) {
            // eslint-disable-next-line no-console
            console.log('TRACE-4:', JSON.stringify(result.trace), 'SIM:', simLogs.slice(0, 12).join(' | '));
        }
        expect(result.purchaseFailed).toBe(false);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
        expect(result.revivals).toBeGreaterThanOrEqual(1);
    });

    it('4b. polls answer AlreadySubscribed forever — never revived, settlement lands via the healthy push', async () => {
        // The broker reports the contract already has a live push
        // subscription — a HEALTHY transport signal, never a failed read,
        // never a revival trigger. The earlier revision treated it as a
        // failure and tore down the healthy shared connection every few
        // seconds while the settlement waited on the push stream.
        const engine = await setupSim({ oneOffPollsError: 'already_subscribed' });
        const result = await runRiseFallHedgeCycle(engine, configWith(), 8);

        expect(result.purchaseFailed).toBe(false);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
        expect(result.revivals).toBe(0);
    });

    it('5. push stalls after the snapshot — polls carry the settlement', async () => {
        const engine = await setupSim({ stallPushAfterSnapshot: true });
        const result = await runRiseFallHedgeCycle(engine, configWith());

        expect(result.purchaseFailed).toBe(false);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
    });

    it('6. socket dropped mid-contract — revival + re-subscribe settle the live contracts', async () => {
        const engine = await setupSim({ dropSocketsAfterMs: 700 });
        const result = await runRiseFallHedgeCycle(engine, configWith(), 6);

        if (result.revivals < 1) {
            // eslint-disable-next-line no-console
            console.log('TRACE-6:', JSON.stringify(result.trace), 'SIM:', simLogs.slice(0, 12).join(' | '));
        }
        expect(result.purchaseFailed).toBe(false);
        expect(result.revivals).toBeGreaterThanOrEqual(1);
        expect(Object.keys(result.settled).sort()).toEqual(['CALL', 'PUT']);
        expect(result.settled.CALL?.profit).toBeGreaterThan(0);
        expect(result.settled.PUT?.profit).toBeLessThan(0);
    });

    it('7. Even + Odd parity hedge — both legs settle and the losing side advances', async () => {
        const engine = await setupSim();
        const config = configWith();
        const legs = engine.createEvenOddHedgeLegSessions(config, 10000);
        const legTypes: Array<'DIGITEVEN' | 'DIGITODD'> = ['DIGITEVEN', 'DIGITODD'];
        const settled: Record<string, number> = {};

        let results: AnyRecord[] = [];
        for (let attempt = 1; attempt <= 5; attempt++) {
            results = await engine.purchaseDigitContractsBatch(
                legTypes.map(legType => ({
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: engine.getEvenOddHedgeLegStake(config, legType === 'DIGITEVEN' ? legs.even : legs.odd, 10000),
                    contractType: legType,
                    duration: 3,
                    durationUnit: 't',
                })),
                { shouldContinue: () => true }
            );
            if (!results.every(r => r.error)) break;
            if (attempt === 5) break;
            await new Promise(resolve => setTimeout(resolve, 200 * attempt));
        }
        const hedgeLegs = results
            .map((r, index) => ({ result: r, legType: legTypes[index] }))
            .filter(leg => !leg.result.error && leg.result.contract_id);
        expect(hedgeLegs).toHaveLength(2);

        hedgeLegs.forEach(({ result: legResult, legType }) => {
            const subscription = engine.subscribeToContractSettlement(
                legResult.contract_id,
                (profit: number) => {
                    settled[legType] = profit;
                },
                300,
                undefined,
                legResult.buy_time ? legResult.buy_time + 3 : null
            );
            activeSubscriptions.push(subscription.unsubscribe);
        });

        const settledInTime = await waitFor(() => Object.keys(settled).length === 2, 25000);
        expect(settledInTime).toBe(true);
        expect(settled.DIGITEVEN).toBeCloseTo(0.6825 - 0.35, 2);
        expect(settled.DIGITODD).toBeCloseTo(-0.35, 2);

        const decision = engine.processEvenOddHedgeResult(
            settled.DIGITEVEN,
            settled.DIGITODD,
            config,
            engine.createEvenOddHedgeLegSessions(config, 10000),
            10000
        );
        expect(decision.combinedPnl).toBeLessThan(0);
        expect(decision.oddSession.currentStake).toBeCloseTo(0.7, 2);
        expect(decision.evenSession.currentStake).toBeCloseTo(0.35, 2);
    });

    it('8. outage with the contract genuinely open — revivals keep trying and NO outcome is ever fabricated', async () => {
        const engine = await setupSim({
            oneOffPollsError: true,
            stallPushAfterSnapshot: true,
            stallPushAcrossReconnects: true,
        });
        // 60-tick contract (15 s) outlives the 12 s observation window:
        // pushes stalled across reconnects, polls erroring, re-subscribe
        // snapshots honestly report "open". The engine must keep reviving
        // and NEVER fabricate a settled outcome.
        const result = await runRiseFallHedgeCycle(engine, configWith(), 60, 12000);

        expect(result.purchaseFailed).toBe(false);
        expect(result.revivals).toBeGreaterThanOrEqual(1);
        expect(Object.keys(result.settled)).toHaveLength(0); // honest: no fabricated outcome
    });
});

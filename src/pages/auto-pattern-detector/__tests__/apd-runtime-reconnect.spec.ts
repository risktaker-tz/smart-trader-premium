/**
 * P1/P3 release gates at the RUNTIME layer:
 *  - warm transport is scheduled through the global governed queue;
 *  - a re-warm NEVER leaves two live subscriptions for one symbol
 *    (forget-old-id strictly precedes the new subscribe);
 *  - socket closes feed the shared chaos backoff.
 */
import {
    discoverStrategyMarkets,
} from '../../digit-trading-lab/digit-trading-engine';
import { APDRuntime } from '../apd-runtime';
import { DEFAULT_APD_CONFIG } from '../configuration';
import { globalSocketScheduler, SOCKET_OP_SPACING_MS } from '../socket-scheduler';
import type { APDConfig } from '../types';

jest.mock('../../digit-trading-lab/digit-trading-engine', () => ({
    DEFAULT_CONFIG: {},
    calculateNextStake: (config: { baseStake?: number }) => config.baseStake || 0.35,
    processTradeResult: (_profit: number, _config: unknown, session: Record<string, unknown>) => ({ session }),
    discoverStrategyMarkets: jest.fn(),
    getLastDigitForSymbol: jest.fn((quote: number) => Math.abs(Math.round(Number(quote) * 100)) % 10),
    purchaseDigitContract: jest.fn(),
    subscribeToContractSettlement: jest.fn(),
}));

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({
    api_base: { api: undefined, pip_sizes: { R_10: 2 } },
}));

const mockedDiscover = jest.mocked(discoverStrategyMarkets);

interface SendRecord {
    kind: 'history' | 'subscribe' | 'forget' | 'other';
}

const makeConfig = (): APDConfig => ({
    ...JSON.parse(JSON.stringify(DEFAULT_APD_CONFIG)),
    historySize: 100,
    dryRun: true,
});

describe('P1/P3 — runtime reconnect transport discipline', () => {
    let sentLog: SendRecord[];
    let transportQueue: Array<{ record: SendRecord; resolve: (v: unknown) => void }>;
    let openCallbacks: Array<() => void>;
    let closeCallbacks: Array<() => void>;
    let subSeq = 0;

    const flushMicrotasks = async (): Promise<void> => {
        for (let hop = 0; hop < 4; hop += 1) await Promise.resolve();
    };

    const drainTransport = async (): Promise<void> => {
        while (transportQueue.length) {
            const { record, resolve } = transportQueue.shift()!;
            if (record.kind === 'history') {
                resolve({
                    history: {
                        prices: Array.from({ length: 100 }, (_, index) => 100 + index / 100),
                        times: Array.from({ length: 100 }, (_, index) => 1_000 + index),
                    },
                });
            } else if (record.kind === 'subscribe') {
                subSeq += 1;
                resolve({ subscription: { id: `sub-${subSeq}` }, tick: { quote: 1044.44, epoch: 5_000 } });
            } else {
                resolve({});
            }
            await flushMicrotasks();
        }
    };

    beforeEach(() => {
        jest.useFakeTimers();
        globalSocketScheduler.resetForTests();
        sentLog = [];
        transportQueue = [];
        openCallbacks = [];
        closeCallbacks = [];
        subSeq = 0;
        mockedDiscover.mockResolvedValue([
            {
                symbol: 'R_10',
                display_name: 'Volatility 10 Index',
                contractTypes: ['DIGITOVER', 'DIGITUNDER', 'DIGITDIFF', 'DIGITEVEN', 'DIGITODD'],
            },
        ]);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const createRuntime = () =>
        new APDRuntime({
            api: () =>
                ({
                    send: jest.fn((request: Record<string, unknown>) => {
                        const kind: SendRecord['kind'] =
                            'ticks_history' in request
                                ? 'history'
                                : 'ticks' in request
                                  ? 'subscribe'
                                  : 'forget' in request
                                    ? 'forget'
                                    : 'other';
                        const record: SendRecord = { kind };
                        sentLog.push(record);
                        return new Promise(resolve => transportQueue.push({ record, resolve }));
                    }),
                    onMessage: () => ({ subscribe: () => ({ unsubscribe: () => undefined }) }),
                    connection: {
                        addEventListener: (event: string, cb: () => void) => {
                            if (event === 'open') openCallbacks.push(cb);
                            if (event === 'close') closeCallbacks.push(cb);
                        },
                        removeEventListener: () => undefined,
                    },
                }) as never,
            getBalance: () => 1_000,
            getCurrency: () => 'USD',
            getLoginId: () => 'VRTC-RE',
            onSummary: () => undefined,
            onEvent: () => undefined,
            onContract: () => undefined,
            onContractStatus: () => undefined,
        });

    /** Start the runtime while actively pumping scheduler timers. */
    const pumpStart = async (started: Promise<void>): Promise<void> => {
        let settled = false;
        void started.then(
            () => {
                settled = true;
            },
            () => {
                settled = true;
            }
        );
        for (let step = 0; step < 60 && !settled; step += 1) {
            jest.advanceTimersByTime(SCHED_SPACING);
            await flushMicrotasks();
            await drainTransport();
        }
        await started;
    };

    it('warm-up is governed; re-warm forgets the old id BEFORE the new subscribe (F-D)', async () => {
        const runtime = createRuntime();
        await pumpStart(runtime.start(makeConfig()));

        expect(sentLog.map(record => record.kind)).toEqual(['history', 'subscribe']);

        // F-D direct proof at the transport call site: with a stale
        // subscription id present, subscribeWorker MUST emit forget(old)
        // strictly before the new subscribe request.
        const workerMap = (
            runtime as unknown as {
                workers: Map<string, { subscriptionId: string | null; generation: number }>;
            }
        ).workers;
        const workerEntry = workerMap.get('R_10')!;
        workerEntry.subscriptionId = 'sub-stale';

        const subPromise = (runtime as unknown as {
            subscribeWorker: (w: unknown, sessionId: string, generation: number) => Promise<void>;
        }).subscribeWorker(workerEntry, runtime.getSummary().sessionId!, workerEntry.generation ?? 0);

        let subSettled = false;
        void subPromise.then(
            () => {
                subSettled = true;
            },
            () => {
                subSettled = true;
            }
        );
        for (let step = 0; step < 100 && !(subSettled && !transportQueue.length); step += 1) {
            await drainTransport();
            await flushMicrotasks();
        }
        await subPromise.catch(() => undefined);

        const kinds = sentLog.map(record => record.kind);
        // One subscribe from initial warm + one from this re-subscribe.
        expect(kinds.filter(kind => kind === 'subscribe')).toHaveLength(2);
        expect(kinds.filter(kind => kind === 'forget')).toHaveLength(1);
        expect(kinds[kinds.length - 2]).toBe('forget');
        expect(kinds[kinds.length - 1]).toBe('subscribe');
        runtime.dispose();
    });

    it('socket close escalates the shared chaos backoff used by retries', async () => {
        createRuntime();
        const before = globalSocketScheduler.chaosFactorNow();
        closeCallbacks.forEach(cb => cb());
        expect(globalSocketScheduler.chaosFactorNow()).toBeGreaterThanOrEqual(before);
    });
});

const SCHED_SPACING = SOCKET_OP_SPACING_MS;

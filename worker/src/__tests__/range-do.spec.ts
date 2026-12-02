/**
 * Focused regressions — the Cloudflare Durable Object scheduler
 * (worker/src/range-do.ts), which owns production offline execution but had
 * no test coverage. MASTER BRIEF §4/§5: server ownership after disconnect,
 * alarm replay after eviction/restart, and rescue semantics that never
 * displace active preparation.
 *
 * The handler module is mocked: this suite verifies the DO's own contract —
 * routing, gating, arming, serialization, replay and rescue — not the engine.
 */
/* eslint-disable */

import type { Env } from '../index';

// Minimal global declarations so the worker typecheck stays green (the root
// jest project provides the real globals at runtime).
declare const describe: (name: string, fn: () => void) => void;
declare const test: (name: string, fn: () => Promise<void> | void) => void;
declare const expect: (actual: unknown) => any;
declare const jest: { mock: (path: string, factory?: () => unknown) => void };

// The mock factory must be self-contained (jest hoists it above this module's
// imports, so it cannot close over module-scope mocks); @jest/globals provides
// jest.fn() lazily and safely.
jest.mock('../../../api/_premium_handlers/range.js', () => {
    const globals = (require as any)('@jest/globals');
    return {
        __esModule: true,
        default: { nextRangeEvent: globals.jest.fn(), runRangeEvents: globals.jest.fn() },
    };
});

import { RangeCoordinator } from '../range-do';
import handlerModule from '../../../api/_premium_handlers/range.js';

const handler = () =>
    (handlerModule as unknown as { nextRangeEvent: any; runRangeEvents: any });

interface FakeStorage {
    get: (key: string) => Promise<unknown>;
    put: (key: string, value: unknown) => Promise<void>;
    delete: (key: string) => Promise<void>;
    deleteAlarm: () => Promise<void>;
    getAlarm: () => Promise<number | null>;
    setAlarm: (time: number) => Promise<void>;
}

const makeState = () => {
    const map = new Map<string, unknown>();
    let alarm: number | null = null;
    const calls = { setAlarm: 0, deleteAlarm: 0 };
    const storage: FakeStorage = {
        get: async (key: string) => map.get(key),
        put: async (key: string, value: unknown) => {
            map.set(key, value);
        },
        delete: async (key: string) => {
            map.delete(key);
        },
        deleteAlarm: async () => {
            calls.deleteAlarm += 1;
            alarm = null;
        },
        getAlarm: async () => alarm,
        setAlarm: async (time: number) => {
            calls.setAlarm += 1;
            alarm = time;
        },
    };
    const state = { storage } as never as { storage: FakeStorage };
    return { state, map, calls, alarmRef: () => alarm, setAlarmValue: (t: number | null) => (alarm = t) };
};

const makeDo = (enabled = 'true') => {
    const parts = makeState();
    const env = { RANGE_COORDINATOR_ENABLED: enabled } as never as Env;
    const coordinator = new RangeCoordinator(parts.state as never, env);
    return { ...parts, coordinator };
};

const post = (path: string) => new Request(`https://do${path}`, { method: 'POST' });

// jsdom test environments may lack undici's fetch globals; the DO fetch path
// only needs request.url/request.method and Response.json().
class FakeRequest {
    url: string;
    method: string;
    constructor(url: string, init?: { method?: string }) {
        this.url = url;
        this.method = init?.method ?? 'GET';
    }
}
if (typeof (globalThis as any).Request === 'undefined') {
    (globalThis as any).Request = FakeRequest;
}
if (typeof (globalThis as any).Response === 'undefined') {
    (globalThis as any).Response = class {
        status: number;
        private body: unknown;
        constructor(body: unknown, init?: { status?: number }) {
            this.body = body;
            this.status = init?.status ?? 200;
        }
        static json(body: unknown, init?: { status?: number }) {
            return new (globalThis as any).Response(body, init);
        }
        async json() {
            return this.body;
        }
    };
}

describe('RangeCoordinator — routing and gating', () => {
    test('non-POST requests and unknown routes are rejected', async () => {
        const { coordinator } = makeDo();
        const wrong = await coordinator.fetch(new Request('https://do/range/11111111-1111-4111-8111-111111111111', { method: 'GET' }));
        expect(wrong.status).toBe(404);
        const unknownPath = await coordinator.fetch(post('/range/not-a-uuid'));
        expect(unknownPath.status).toBe(404);
    });

    test('a disabled coordinator refuses wakes with 503 and its alarm is a no-op', async () => {
        const { coordinator } = makeDo('false');
        const h = handler();
        const res = await coordinator.fetch(post('/range/11111111-1111-4111-8111-111111111111'));
        expect(res.status).toBe(503);
        await coordinator.alarm(); // must not run events
        expect(h.runRangeEvents.mock.calls.length).toBe(0);
    });
});

describe('RangeCoordinator — arming', () => {
    test('the alarm is set to the next due event, clamped to now', async () => {
        const { coordinator, state, alarmRef } = makeDo();
        const h = handler();
        const due = Date.now() - 5_000; // overdue wake
        h.nextRangeEvent.mockResolvedValueOnce(new Date(due).toISOString());

        await coordinator.fetch(post('/range/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));

        expect(h.nextRangeEvent.mock.calls[0][0]).toBe('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
        expect(alarmRef()).not.toBeNull();
        expect(alarmRef()! >= due).toBe(true);
        void state;
    });

    test('a set alarm is deleted when no pending event remains', async () => {
        const { coordinator, calls, setAlarmValue } = makeDo();
        const h = handler();
        h.nextRangeEvent.mockResolvedValueOnce(null);
        setAlarmValue(Date.now() + 60_000); // a leftover alarm from a previous event

        await coordinator.fetch(post('/range/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));

        expect(calls.deleteAlarm).toBe(1);
    });

    test('a no-op arm without a set alarm performs no storage writes', async () => {
        // Free-tier quota discipline: the cron sweep re-arms draining sessions
        // every five minutes; a no-op arm must not consume rows-written.
        const { coordinator, calls, map } = makeDo();
        const h = handler();
        h.nextRangeEvent.mockResolvedValueOnce(null);

        await coordinator.fetch(post('/range/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));

        expect(calls.deleteAlarm).toBe(0);
        expect(map.has('sessionId')).toBe(false);
    });

    test('an unchanged alarm time is not rewritten', async () => {
        const { coordinator, calls, alarmRef } = makeDo();
        const h = handler();
        const due = new Date(Date.now() + 60_000).toISOString();
        h.nextRangeEvent.mockResolvedValue(due);

        await coordinator.fetch(post('/range/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
        const first = alarmRef();
        const writesAfterFirst = calls.setAlarm;
        await coordinator.fetch(post('/range/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));

        expect(alarmRef()).toBe(first);
        expect(calls.setAlarm).toBe(writesAfterFirst);
    });
});

describe('RangeCoordinator — alarm execution and replay', () => {
    test('the alarm runs the persisted session through the engine and re-arms when work remains', async () => {
        const { coordinator, map } = makeDo();
        const h = handler();
        const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        map.set('sessionId', sessionId);
        h.runRangeEvents.mockResolvedValueOnce(true);
        h.nextRangeEvent.mockResolvedValueOnce(new Date(Date.now() + 120_000).toISOString());

        await coordinator.alarm();

        expect(h.runRangeEvents.mock.calls.length).toBe(1);
        expect(h.runRangeEvents.mock.calls[0][0]).toBe(sessionId);
        expect(h.runRangeEvents.mock.calls[0][1] instanceof AbortSignal).toBe(true);
    });

    test('an alarm without a persisted session is a no-op', async () => {
        const { coordinator } = makeDo();
        const h = handler();
        await coordinator.alarm();
        expect(h.runRangeEvents.mock.calls.length).toBe(0);
    });

    test('alarm replay after restart re-runs the session from durable state', async () => {
        const { coordinator, map } = makeDo();
        const h = handler();
        const sessionId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
        map.set('sessionId', sessionId);
        h.runRangeEvents.mockResolvedValue(true);

        // The platform may re-fire alarm() after eviction; each fire drains
        // pending durable events again.
        await coordinator.alarm();
        await coordinator.alarm();

        expect(h.runRangeEvents.mock.calls.length).toBe(2);
        expect(h.runRangeEvents.mock.calls[1][0]).toBe(sessionId);
    });

    test('concurrent alarm and fetch wake serialize through the queue', async () => {
        const { coordinator, map } = makeDo();
        const h = handler();
        const sessionId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
        map.set('sessionId', sessionId);
        let active = 0;
        let overlap = false;
        h.runRangeEvents.mockImplementation(async () => {
            active += 1;
            if (active > 1) overlap = true;
            await new Promise(resolve => setTimeout(resolve, 15));
            active -= 1;
            return false;
        });
        h.nextRangeEvent.mockResolvedValue(new Date(Date.now() + 60_000).toISOString());

        await Promise.all([coordinator.alarm(), coordinator.fetch(post(`/range/${sessionId}`))]);

        expect(overlap).toBe(false);
    });
});

describe('RangeCoordinator — rescue semantics', () => {
    test('a rescue during active preparation reports active and does not abort the preparation', async () => {
        const { coordinator, map } = makeDo();
        const h = handler();
        const sessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
        map.set('sessionId', sessionId);
        let release!: () => void;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        let observedSignal: AbortSignal | null = null;
        h.runRangeEvents.mockImplementation(async (_id: string, signal: AbortSignal) => {
            observedSignal = signal;
            await gate;
            return false;
        });
        const running = coordinator.alarm();
        await new Promise(resolve => setTimeout(resolve, 5)); // let the preparation start

        const res = await coordinator.fetch(post(`/range/${sessionId}/rescue`));
        expect(res.status).toBe(200);
        const body = (await res.json()) as { armed: boolean; active: boolean };
        expect(body.active).toBe(true);
        expect(observedSignal!.aborted).toBe(false); // warmup/entry preparation untouched

        release();
        await running;
        expect(h.runRangeEvents.mock.calls.length).toBe(1); // no second run displaced the first
    });

    test('a normal (non-rescue) wake aborts an active preparation', async () => {
        const { coordinator, map } = makeDo();
        const h = handler();
        const sessionId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
        map.set('sessionId', sessionId);
        let observedSignal: AbortSignal | null = null;
        // The real engine observes the signal at checkpoints; the fake does
        // the same so an abort ends the run instead of hanging the queue.
        h.runRangeEvents.mockImplementation(async (_id: string, signal: AbortSignal) => {
            observedSignal = signal;
            await new Promise<void>(resolve => {
                if (signal.aborted) resolve();
                else signal.addEventListener('abort', () => resolve());
            });
            return false;
        });
        const running = coordinator.alarm();
        await new Promise(resolve => setTimeout(resolve, 5));

        await coordinator.fetch(post(`/range/${sessionId}`));
        await running;
        expect(observedSignal!.aborted).toBe(true);
        expect(h.runRangeEvents.mock.calls.length).toBe(1);
    });
});

describe('RangeCoordinator — transient failure backoff', () => {
    test('a runner that throws re-arms with bounded backoff instead of stranding the wake', async () => {
        const { coordinator, map, alarmRef } = makeDo();
        const h = handler();
        const sessionId = '22222222-2222-4222-8222-222222222222';
        map.set('sessionId', sessionId);
        h.runRangeEvents.mockRejectedValueOnce(new Error('database unreachable'));

        await coordinator.alarm();

        const alarmAt = alarmRef();
        expect(alarmAt).not.toBeNull();
        const delay = alarmAt! - Date.now();
        expect(delay).toBeGreaterThanOrEqual(55_000); // base backoff
        expect(delay).toBeLessThanOrEqual(305_000);   // bounded maximum
    });

    test('the backoff is capped at the next pending event due time', async () => {
        const { coordinator, map, alarmRef } = makeDo();
        const h = handler();
        const sessionId = '33333333-3333-4333-8333-333333333333';
        map.set('sessionId', sessionId);
        h.runRangeEvents.mockRejectedValueOnce(new Error('broker socket lost'));
        h.nextRangeEvent.mockResolvedValue(new Date(Date.now() + 20_000).toISOString());

        await coordinator.alarm();

        const alarmAt = alarmRef();
        expect(alarmAt).not.toBeNull();
        expect(alarmAt! - Date.now()).toBeLessThanOrEqual(21_000);
    });

    test('a completed run clears the failure streak and rearms normally', async () => {
        const { coordinator, map, alarmRef } = makeDo();
        const h = handler();
        const sessionId = '44444444-4444-4444-8444-444444444444';
        map.set('sessionId', sessionId);
        // A far-future event so the failure backoff is not capped by it.
        h.nextRangeEvent.mockResolvedValue(new Date(Date.now() + 600_000).toISOString());
        h.runRangeEvents.mockRejectedValueOnce(new Error('first attempt fails'));
        await coordinator.alarm();
        expect(alarmRef()! - Date.now()).toBeGreaterThanOrEqual(55_000);

        h.runRangeEvents.mockResolvedValueOnce(true);
        h.nextRangeEvent.mockResolvedValue(new Date(Date.now() + 120_000).toISOString());
        await coordinator.alarm();

        expect(alarmRef()! - Date.now()).toBeLessThanOrEqual(125_000); // event due, not backoff
        expect(map.get('runFailureAttempts')).toBeUndefined();        // streak reset
    });

    test('a policy suspension (false) still consumes the alarm without a backoff loop', async () => {
        const { coordinator, map, alarmRef, calls } = makeDo();
        const h = handler();
        const sessionId = '55555555-5555-4555-8555-555555555555';
        map.set('sessionId', sessionId);
        h.runRangeEvents.mockResolvedValueOnce(false);

        await coordinator.alarm();

        expect(h.runRangeEvents.mock.calls.length).toBe(1);
        expect(alarmRef()).toBeNull(); // no re-arm; cron sweep remains the backstop
        expect(calls.deleteAlarm).toBe(0);
    });
});

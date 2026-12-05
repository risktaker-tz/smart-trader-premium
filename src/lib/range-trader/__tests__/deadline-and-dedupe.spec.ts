/**
 * Focused regressions — deadline enforcement and duplicate Force Sync.
 * MASTER BRIEF §4: "Enforce trade count, stop-loss, take-profit and session
 * deadline before subsequent buys" — the deadline gates (SESSION_DEADLINE /
 * TRADING_DEADLINE) had no deterministic coverage. MASTER BRIEF §3.3:
 * repeated Force Sync clicks must be safe — a layer that already holds a
 * pending bridge must never double-queue.
 */
import { FakeClock } from '../clock';
import { MockBroker } from '../broker';
import { InMemoryRangeStore } from '../test-support/in-memory-store';
import { EngineDeps, forceSyncLayer, processDueEvents, startSession, StartCommand } from '../engine';

const HOUR = 3600_000;
const G15 = 900;
const T0 = 10 * HOUR; // 10:00 UTC — a 15M boundary

const buildCmd = (overrides: Partial<StartCommand> = {}): StartCommand => ({
    session_id: undefined,
    name: 'Deadline regression',
    user_id: 'u1',
    strategy: {
        duration_value: 15,
        duration_unit: 'm',
        grid_seconds: G15,
        base_stake: 1,
        max_stake: 5,
        max_layer_stake: 5,
        max_open_exposure: 10,
        max_daily_loss: 50,
        max_trades_per_session: 10,
        max_layers: 3,
        max_recovery_rounds: 3,
        recovery_enabled: false,
        recovery_multiplier: 2,
        take_profit: null,
        stop_loss: null,
        trading_deadline_utc: null,
        allow_sub_15m_supervised: false,
    },
    account_kind: 'practice',
    deriv_connection_id: 'conn1',
    loginid: 'VRX12345',
    is_virtual: true,
    currency: 'USD',
    layers: [{ symbol: 'R_100', contract_type: 'CALL', direction: 'call' }],
    ...overrides,
});

type MockBrokerConfig0 = ConstructorParameters<typeof MockBroker>[0];

const harness = (overrides: Partial<MockBrokerConfig0> = {}) => {
    const clock = new FakeClock(T0);
    const broker = new MockBroker({ latencyMs: 100, expiryDriftMs: 0, balance: 10000, ...overrides } as never);
    broker.timeSource = () => clock.nowMs();
    const store = new InMemoryRangeStore();
    const deps = (): EngineDeps => ({
        store,
        broker,
        clock,
        onBoundaryToleranceMs: 2000,
        executionLatencyMs: 300,
        alignmentToleranceMs: 5000,
        reconcilePollMs: 1000,
        skipBrokerPreparation: true,
    });
    return { store, broker, clock, deps };
};

describe('deadline enforcement (acceptance matrix: Stop and limits)', () => {
    test('TRADING_DEADLINE: a deadline already reached at the entry boundary blocks the purchase before any quote', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd({
            strategy: { ...buildCmd().strategy, trading_deadline_utc: new Date(T0).toISOString() },
        }));
        // The deadline wins when an entry would be due at the same instant.
        await processDueEvents(h.deps(), session.id);

        expect(h.broker.stats.proposals).toBe(0);
        expect(h.broker.stats.buys).toBe(0);
        expect(h.store.intents).toHaveLength(0);
        expect(await h.store.listPendingEvents(session.id)).toHaveLength(0);
        expect(await h.store.loadSession(session.id)).toMatchObject({
            status: 'stopped', stop_reason: 'trading deadline reached',
        });
        expect(h.store.journal.map(entry => entry.kind)).toContain('deadline_reached');
    });

    test('TRADING_DEADLINE: a deadline that passes after the quote aborts the intent before submission', async () => {
        const h = harness();
        const deadline = T0 + 500_000;
        await startSession(h.deps(), buildCmd({
            strategy: { ...buildCmd().strategy, trading_deadline_utc: new Date(deadline).toISOString() },
        }));
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const quote = await propose(request);
            h.clock.advance(600_000); // quote processing crosses the deadline
            return quote;
        };

        await processDueEvents(h.deps());

        expect(h.broker.stats.buys).toBe(0);
        expect(h.store.intents[0].status).toBe('aborted');
        expect(h.store.intents[0].submitted_utc).toBeNull();
        expect(h.store.intents[0].error).toContain('deadline passed before the order was sent');
    });

    test('SESSION_DEADLINE: an already-armed session with a past window end stops before a purchase', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const stored = await h.store.loadSession(session.id);
        await h.store.saveSession({ ...stored!, session_end_utc: new Date(T0 - 1).toISOString() });

        await processDueEvents(h.deps());

        expect(h.broker.stats.buys).toBe(0);
        expect(h.broker.stats.proposals).toBe(0);
        expect(h.store.intents).toHaveLength(0);
        expect(await h.store.listPendingEvents(session.id)).toHaveLength(0);
        expect(await h.store.loadSession(session.id)).toMatchObject({
            status: 'stopped', stop_reason: 'trading deadline reached',
        });
        expect(h.store.journal.map(entry => entry.kind)).toContain('deadline_reached');
    });
});

describe('duplicate Force Sync (acceptance matrix: repeated clicks produce no duplicate)', () => {
    test('a second Force Sync while the bridge is pending is rejected without double-queuing', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerId = (await h.store.listLayers(session.id))[0].id;

        const first = await forceSyncLayer(h.deps(), session.id, layerId, 'user', { queue: true });
        expect(first.queued).toBe(true);

        await expect(forceSyncLayer(h.deps(), session.id, layerId, 'user', { queue: true })).rejects.toMatchObject({
            code: 'ALREADY_BRIDGE',
        });

        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.kind === 'bridge_due')).toHaveLength(1);
        expect(pending.filter(e => e.kind === 'entry_due')).toHaveLength(0);
        expect(h.store.intents.length).toBe(0); // nothing was submitted or quoted yet

        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1); // exactly one bridge contract
        const bridge = h.store.intents[0];
        expect(bridge.is_bridge).toBe(true);
        expect(bridge.status).toBe('confirmed');
    });

    test('after the bridge settles the layer accepts a further Force Sync again', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerId = (await h.store.listLayers(session.id))[0].id;
        await forceSyncLayer(h.deps(), session.id, layerId, 'user', { queue: true });
        await processDueEvents(h.deps());
        const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
        h.clock.advance(expiry - h.clock.nowMs() + 1);
        await processDueEvents(h.deps()); // settle + schedule continuation
        const layer = (await h.store.listLayers(session.id)).find(l => l.id === layerId)!;
        expect(layer.status).toBe('waiting_boundary'); // bridge lifecycle restored

        const again = await forceSyncLayer(h.deps(), session.id, layerId, 'user', { queue: true });
        expect(again.queued).toBe(true);
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.kind === 'bridge_due')).toHaveLength(1);
    });

    test('the queued bridge still lands on the next boundary and resumes the full grid', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerId = (await h.store.listLayers(session.id))[0].id;
        await forceSyncLayer(h.deps(), session.id, layerId, 'user', { queue: true });
        await processDueEvents(h.deps());

        expect(h.broker.stats.buys).toBe(1);
        const bridge = h.store.intents[0];
        expect(bridge.is_bridge).toBe(true);
        expect(bridge.status).toBe('confirmed');
        const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
        const boundary = Math.ceil((expiry - 900_000) / (G15 * 1000)) * G15 * 1000 + 900_000;
        expect(Math.abs(expiry - boundary)).toBeLessThanOrEqual(1000); // expiry ≈ the next 15M boundary

        // settle, then the normal grid resumes
        h.clock.advance(expiry - h.clock.nowMs() + 1);
        await processDueEvents(h.deps());
        await processDueEvents(h.deps());
        const settled = h.store.intents.filter(i => i.status === 'confirmed');
        expect(settled.length).toBeGreaterThanOrEqual(2);
    });
});

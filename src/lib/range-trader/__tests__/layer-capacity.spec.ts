/**
 * Focused regressions — the Layer Limit contract (MASTER BRIEF §6 layer cap).
 * The operator reported that an open/stopped layer prevented adding another
 * one: addLayer counted retired records against the cap and derived seq from
 * the raw array length. The cap must bound CONCURRENT layers only.
 */
import { FakeClock } from '../clock';
import { MockBroker } from '../broker';
import { InMemoryRangeStore } from '../test-support/in-memory-store';
import { EngineDeps, addLayer, startSession, StartCommand, stopLayer } from '../engine';

const HOUR = 3600_000;
const G15 = 900;
const T0 = 10 * HOUR;

const buildCmd = (overrides: Partial<StartCommand> = {}): StartCommand => ({
    session_id: undefined,
    name: 'Layer capacity regression',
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
        max_layers: 2,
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

describe('layer cap — concurrent layers, not lifetime records', () => {
    test('a stopped layer frees its slot: a replacement can be added with a fresh schedule', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd({ strategy: { ...buildCmd().strategy, max_layers: 1 } }));
        const layerA = (await h.store.listLayers(session.id))[0];
        await stopLayer(h.deps(), session.id, layerA.id, 'user');

        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'PUT', direction: 'put', barrier: null, barrier_offset: null,
        }, 'user');

        expect(layerB.seq).toBe(2); // sequences never reuse retired numbers
        expect(layerB.label).toBe('L2');
        expect(layerB.status).toBe('waiting_boundary');
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.some(e => e.kind === 'entry_due' && e.layer_id === layerB.id)).toBe(true);
        expect(pending.some(e => e.layer_id === layerA.id)).toBe(false); // A stays retired
    });

    test('the cap still bounds concurrent active layers', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'PUT', direction: 'put', barrier: null, barrier_offset: null,
        }, 'user');
        await expect(addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user')).rejects.toMatchObject({ code: 'LAYER_CAP' });
    });

    test('a manually sold layer frees its slot too', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        const a = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        await h.store.saveLayer({ ...a, status: 'manually_sold', suppress_auto_replace: true });

        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'PUT', direction: 'put', barrier: null, barrier_offset: null,
        }, 'user');
        expect(layerB.seq).toBe(2);
    });

    test('stopping one of two layers and adding another keeps distinct ids and schedules', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'PUT', direction: 'put', barrier: null, barrier_offset: null,
        }, 'user');
        await stopLayer(h.deps(), session.id, layerA.id, 'user');

        const layerC = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user');

        const ids = new Set([layerA.id, layerB.id, layerC.id]);
        expect(ids.size).toBe(3); // B was never overwritten or reused
        expect(layerC.seq).toBe(3);
        // B and C both hold independent scheduled work; A holds none.
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.kind === 'entry_due').map(e => e.layer_id).sort())
            .toEqual([layerB.id, layerC.id].sort());
    });
});

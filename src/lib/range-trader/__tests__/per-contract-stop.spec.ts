/**
 * Focused regressions — per-contract isolation of Stop and Sell.
 *
 * The operator's field report: Stop on a specific contract must affect only
 * that contract; Sell on a specific contract must sell immediately and affect
 * only that contract; a sold or stopped contract's chain ends without
 * suppressing the layer — the layer keeps its own grid cadence, ready for new
 * activities; a fully settled contract cleans away with no resume action.
 * Journal writes are display-only: a failed write must never fail the op.
 */
import { FakeClock } from '../clock';
import { MockBroker } from '../broker';
import { InMemoryRangeStore } from '../test-support/in-memory-store';
import {
    EngineDeps,
    addLayer,
    processDueEvents,
    resumeLayer,
    sellContracts,
    startSession,
    StartCommand,
    stopContract,
    stopLayer,
} from '../engine';

const HOUR = 3600_000;
const G15 = 900;
const T0 = 10 * HOUR; // 10:00 UTC — a 15M boundary

const buildCmd = (overrides: Partial<StartCommand> = {}): StartCommand => ({
    session_id: undefined,
    name: 'Per-contract isolation regression',
    user_id: 'u1',
    strategy: {
        duration_value: 15,
        duration_unit: 'm',
        grid_seconds: G15,
        base_stake: 1,
        max_stake: 10,
        max_layer_stake: 10,
        max_open_exposure: 20,
        max_daily_loss: 50,
        max_trades_per_session: 50,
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

describe('per-contract Stop — only the specified contract is affected', () => {
    test('stopping one contract severs its chain at settlement; the layer keeps its grid cadence; no resume exists', async () => {
        const h = harness({ priceWalk: () => 900 }); // every CALL loses
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await processDueEvents(h.deps()); // A buys at boundary T0
        const open = await h.store.listOpenContracts(session.id);
        expect(open).toHaveLength(1);
        const buysAtStop = h.broker.stats.buys;

        const result = await stopContract(h.deps(), session.id, open[0].id, 'user:u1');
        expect(result).toMatchObject({ stopped: true, already_settled: false });
        const layerAfterStop = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        // The LAYER is untouched — no suppression, no stopped status, cadence intact.
        expect(layerAfterStop.suppress_auto_replace).toBe(false);
        expect(layerAfterStop.status).toBe('open_contract');
        expect(layerAfterStop.config.stopped_contracts).toEqual([open[0].id]);

        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps()); // settle the stopped contract
        await processDueEvents(h.deps()); // its chain severs; layer re-arms on the grid

        expect(h.store.settlements.length).toBe(1); // one outcome for the stopped contract
        const layerSevered = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerSevered.config.stopped_contracts).toEqual([]); // settled id self-cleans
        expect(layerSevered.suppress_auto_replace).toBe(false); // no resume needed — nothing to resume
        expect(layerSevered.status).toBe('waiting_boundary');
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.some(e => e.layer_id === layerA.id && e.kind === 'entry_due')).toBe(true);

        // The layer's NEXT ordinary entry happens at the next grid boundary —
        // no expiry-bound replacement chased the stopped contract.
        h.clock.advance(G15 * 1000 - 5000); // exactly to the scheduled boundary
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys - buysAtStop).toBe(1);
        const layerFinal = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerFinal.trade_count).toBe(2); // original + next scheduled entry
    });

    test('stopping a contract leaves a sibling layer completely untouched', async () => {
        const h = harness({ priceWalk: () => 900 });
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user:u1');
        await processDueEvents(h.deps()); // A and B both buy at T0
        const open = await h.store.listOpenContracts(session.id);
        expect(open).toHaveLength(2);
        const aContract = open.find(c => c.layer_id !== layerB.id)!;
        await stopContract(h.deps(), session.id, aContract.id, 'user:u1');
        const bLayer = (await h.store.listLayers(session.id)).find(l => l.id === layerB.id)!;
        expect(bLayer.suppress_auto_replace).toBe(false);
        expect(bLayer.config.stopped_contracts ?? []).toEqual([]);
        // B's chain continues normally: its settlement still spawns its own
        // expiry-bound continuation (B was NOT stopped).
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());
        await processDueEvents(h.deps());
        const bContracts = h.store.contracts.filter(c => c.layer_id === layerB.id);
        expect(bContracts.length).toBeGreaterThanOrEqual(2); // B bought again after settling
    });

    test('Stop on an already-settled contract is an idempotent clean-away ack', async () => {
        const h = harness({ priceWalk: () => 900 });
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        await stopContract(h.deps(), session.id, open[0].id, 'user:u1');
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());
        const again = await stopContract(h.deps(), session.id, open[0].id, 'user:u1');
        expect(again).toMatchObject({ stopped: true, already_settled: true, broker_contract_id: null });
        expect(h.store.settlements.length).toBe(1); // exactly one outcome, still
    });

    test('a failed journal write never fails the Stop — state is still applied', async () => {
        const h = harness({ priceWalk: () => 900 });
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        jest.spyOn(h.store, 'putJournal').mockRejectedValueOnce(new Error('kind not allowed by pending migration'));
        const result = await stopContract(h.deps(), session.id, open[0].id, 'user:u1');
        expect(result.stopped).toBe(true); // the op did not 500 on a display-data failure
        const layer = (await h.store.listLayers(session.id))[0];
        expect(layer.config.stopped_contracts).toEqual([open[0].id]); // fence applied
    });
});

describe('per-contract Sell — immediate, isolated, layer keeps trading', () => {
    test('selling one contract affects only it: layer not suppressed, next grid entry scheduled, sibling untouched', async () => {
        const h = harness({ priceWalk: () => 1001 }); // CALLs win — resellable
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user:u1');
        await processDueEvents(h.deps()); // A and B buy at T0
        const open = await h.store.listOpenContracts(session.id);
        expect(open).toHaveLength(2);
        const aContract = open.find(c => c.layer_id !== layerB.id)!;
        const buysAtSell = h.broker.stats.buys;

        const results = await sellContracts(h.deps(), session.id, 'one', [aContract.id], 'user:u1');
        expect(results).toHaveLength(1); // exactly the specified contract
        expect(results[0].state).toBe('sold');
        expect(results[0].sold_for).not.toBeNull();
        expect(h.broker.stats.sells).toBe(1); // one immediate broker sale — no detour

        const layerA = (await h.store.listLayers(session.id)).find(l => l.id !== layerB.id)!;
        expect(layerA.suppress_auto_replace).toBe(false); // the layer is NOT stopped by the sale
        expect(layerA.status).not.toBe('manually_sold');
        // The sale IS the severance: a terminal row can never spawn a
        // continuation, so no stop marker is kept for it.
        expect(layerA.config.stopped_contracts ?? []).toEqual([]);

        h.clock.advance(G15 * 1000 + 3000); // just past both expiries, near the next boundary
        await processDueEvents(h.deps());
        await processDueEvents(h.deps());
        // A's sold chain severed → the layer re-armed and RE-ENTERED on its
        // next grid boundary; B continued independently via its continuation.
        const layerAFinal = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerAFinal.config.stopped_contracts ?? []).toEqual([]);
        expect(h.broker.stats.buys - buysAtSell).toBe(2);
        const aContracts = h.store.contracts.filter(c => c.layer_id === layerA.id);
        expect(aContracts.length).toBeGreaterThanOrEqual(2); // the sold leg + the re-entry
        expect(aContracts.filter(c => c.status === 'open').length).toBe(1); // the re-entry is active
        const soldRows = h.store.contracts.filter(c => c.id === aContract.id);
        expect(soldRows[0].status).toBe('sold'); // cleaned from open positions
    });

    test('a sale whose response was lost reconciles through the sold branch: one outcome, layer keeps trading', async () => {
        const h = harness({ priceWalk: () => 1001 }); // CALLs win at expiry
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await processDueEvents(h.deps()); // A buys at T0
        const open = await h.store.listOpenContracts(session.id);
        // Simulate the lost sell response: the broker sold it but our row
        // still looks open with sell_requested set (sellContracts' unknown path).
        const row = h.store.contracts.find(c => c.id === open[0].id)!;
        row.sell_requested = true;
        await h.store.saveContract(row);
        await h.broker.sell(row.broker_contract_id); // broker-side sale landed; our response was lost
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());
        await processDueEvents(h.deps());
        expect(h.store.settlements.length).toBe(1); // the sale outcome recorded exactly once
        const layerFinal = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerFinal.suppress_auto_replace).toBe(false); // the layer is never suppressed by it
        expect(layerFinal.config.stopped_contracts ?? []).toEqual([]); // marker self-cleaned
        expect(layerFinal.status).toBe('waiting_boundary');
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.some(e => e.layer_id === layerA.id && e.kind === 'entry_due')).toBe(true); // re-armed
    });

    test('bulk Sell Selected affects exactly the selected contracts', async () => {
        const h = harness({ priceWalk: () => 1001 });
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user:u1');
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        const [aContract, bContract] = [open.find(c => c.layer_id !== layerB.id)!, open.find(c => c.layer_id === layerB.id)!];
        const results = await sellContracts(h.deps(), session.id, 'selected', [aContract.id], 'user:u1');
        expect(results.map(r => r.contract_row_id)).toEqual([aContract.id]); // only the selection
        expect(results[0].state).toBe('sold');
        const bRow = h.store.contracts.find(c => c.id === bContract.id)!;
        expect(bRow.status).toBe('open'); // the unselected sibling contract is untouched
        const bLayer = (await h.store.listLayers(session.id)).find(l => l.id === layerB.id)!;
        expect(bLayer.config.stopped_contracts ?? []).toEqual([]);
    });
});

describe('layer-level Stop/Resume remains the explicit layer control', () => {
    test('Stop layer suppresses the whole layer and only Resume clears it', async () => {
        const h = harness({ priceWalk: () => 900 });
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await stopLayer(h.deps(), session.id, layerA.id, 'user:u1');
        const stopped = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(stopped.suppress_auto_replace).toBe(true);
        await resumeLayer(h.deps(), session.id, layerA.id, 'user:u1');
        const resumed = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(resumed.suppress_auto_replace).toBe(false);
        expect(resumed.status).toBe('waiting_boundary');
    });
});

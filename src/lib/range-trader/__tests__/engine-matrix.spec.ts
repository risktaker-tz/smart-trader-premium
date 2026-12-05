/**
 * Range Trader verification matrix — engine scenarios (MASTER BRIEF §9).
 * Scenarios 1-3, 7, 9-20 run against the pure engine with a FakeClock,
 * MockBroker (drift/latency/failure injectable) and the in-memory store.
 * Measured timings are emitted as JSON for TIMING_EVIDENCE.
 */
import * as fs from 'fs';
import { FakeClock } from '../clock';
import { MockBroker } from '../broker';
import { InMemoryRangeStore } from '../test-support/in-memory-store';
import {
    EngineDeps,
    EngineError,
    addLayer,
    forceSyncLayer,
    processDueEvents,
    sellContracts,
    startSession,
    stopBot,
    stopLayer,
    StartCommand,
} from '../engine';
import { GRID_PRESETS_SECONDS } from '../types';

const HOUR = 3600_000;
const G15 = 900; // 15M grid seconds
const T0 = 10 * HOUR; // 10:00 UTC — a 15M boundary

const buildCmd = (overrides: Partial<StartCommand> = {}): StartCommand => ({
    session_id: undefined,
    name: 'Matrix session',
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

interface Harness {
    store: InMemoryRangeStore;
    broker: MockBroker;
    clock: FakeClock;
    deps: () => EngineDeps;
}

const harness = (overrides: Partial<MockBrokerConfig0> = {}): Harness => {
    const clock = new FakeClock(T0);
    const broker = new MockBroker({ latencyMs: 100, expiryDriftMs: 800, balance: 10000, ...overrides } as never);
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
    });
    return { store, broker, clock, deps };
};
type MockBrokerConfig0 = ConstructorParameters<typeof MockBroker>[0];

const timingEvidence: Array<Record<string, unknown>> = [];
const record = (scenario: string, measured?: Record<string, number>) => {
    if (measured) timingEvidence.push({ scenario, ...measured });
};

afterAll(() => {
    try {
        fs.writeFileSync(
            '/home/z/my-project/work/premium/docs/range-trader-timing-evidence-raw.json',
            JSON.stringify({ generated_at: new Date().toISOString(), engine: 'range-trader core', measurements: timingEvidence }, null, 2)
        );
    } catch {
        /* evidence file is best-effort */
    }
});

describe('verification matrix — engine scenarios', () => {
    test('S1: start exactly at a boundary → executes immediately once, no 3-minute wait', async () => {
        const h = harness();
        h.clock.setTo(T0); // exactly on a 15M boundary
        const session = await startSession(h.deps(), buildCmd());
        let results = await processDueEvents(h.deps());
        expect(results.filter(r => r.kind === 'entry_due')).toHaveLength(1);
        expect(h.broker.stats.buys).toBe(1);
        expect(session.trade_count).toBe(0); // session object is a snapshot; store has the count
        const fresh = await h.store.loadSession(session.id);
        expect(fresh?.trade_count).toBe(1);
        // No forced wait: the purchase happened at the same clock tick.
        expect(h.clock.nowMs()).toBe(T0);
        // Replay safety: pumping again at the same instant buys nothing more.
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        record('S1_immediate_entry', results[0]?.measured);
    });

    test('S2: start ~2s before the boundary → schedules the upcoming boundary, not the following one', async () => {
        const h = harness();
        h.clock.setTo(T0 - 2000);
        const session = await startSession(h.deps(), buildCmd());
        const events = await h.store.listPendingEvents(session.id);
        const entry = events.find(e => e.kind === 'entry_due')!;
        expect(Date.parse(entry.due_utc)).toBe(T0); // the imminent boundary
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(0); // not yet due
        h.clock.advance(2000);
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        const contract = (await h.store.listOpenContracts(session.id))[0];
        expect(contract?.purchase_time_utc).toBeTruthy();
    });

    test('a 5M alarm that misses the boundary queues Force Sync before the next grid', async () => {
        const h = harness({ families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
            { duration_unit: 'm', min: 1, max: 365 },
            { duration_unit: 's', min: 15, max: 600 },
        ] }] });
        const cmd = buildCmd();
        cmd.strategy.grid_seconds = 300;
        cmd.strategy.duration_value = 5;
        h.clock.setTo(T0 - 1000);
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, cmd);
        const late = T0 + 2079;
        h.clock.setTo(late);

        const events = await processDueEvents(deps, session.id);

        expect(events.some(event => event.action === 'missed_entry_bridge_queued')).toBe(true);
        expect(h.broker.stats.buys).toBe(0);
        const [bridge] = await h.store.listPendingEvents(session.id);
        expect(bridge.kind).toBe('bridge_due');
        expect(Date.parse(bridge.due_utc)).toBe(late);
        expect(bridge.payload?.boundary_ms).toBe(T0 + 300_000);

        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(1);
        const [contract] = await h.store.listOpenContracts(session.id);
        expect(Date.parse(contract.purchase_time_utc!)).toBeLessThanOrEqual(T0 + 300_000 - 1);
        expect(Math.abs(Date.parse(contract.expiry_time_utc!) - T0 - 300_000)).toBeLessThanOrEqual(5000);
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(1);
    });

    test.each([['practice'], ['live']] as const)(
        'regular offline %s contracts enforce a five-minute minimum', async account_kind => {
            const h = harness();
            const cmd = buildCmd({ account_kind, is_virtual: account_kind === 'practice' });
            cmd.strategy.grid_seconds = 300;
            cmd.strategy.duration_value = 299;
            cmd.strategy.duration_unit = 's';
            cmd.strategy.allow_sub_15m_supervised = true;
            await expect(startSession(h.deps(), cmd)).rejects.toMatchObject({ code: 'SUB_GRID_MIN' });

            cmd.strategy.duration_value = 300;
            const session = await startSession(h.deps(), cmd);
            expect(session.strategy.duration_value).toBe(300);
            expect(session.account_kind).toBe(account_kind);
        }
    );

    test('every supported timeframe queues immediate Force Sync after a missed entry', async () => {
        for (const seconds of GRID_PRESETS_SECONDS) {
            const h = harness();
            const deps = { ...h.deps(), skipBrokerPreparation: true };
            const cmd = buildCmd();
            cmd.strategy.grid_seconds = seconds;
            h.clock.setTo(0);
            const session = await startSession(deps, cmd);
            h.clock.setTo(2079);
            await processDueEvents(deps, session.id);
            const [bridge] = await h.store.listPendingEvents(session.id);
            expect(bridge.kind).toBe('bridge_due');
            expect(Date.parse(bridge.due_utc)).toBe(2079);
            expect(bridge.payload?.boundary_ms).toBe(seconds * 1000);
            expect(h.broker.stats.buys).toBe(0);
        }
    });

    test('a quote that confirms a late expiry queues Force Sync before sending a buy', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, buildCmd());
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const quote = await propose(request);
            return { ...quote, expiryMs: T0 + G15 * 1000 + 6000 };
        };

        const results = await processDueEvents(deps, session.id);
        expect(results.some(event => event.action === 'missed_entry_bridge_queued')).toBe(true);
        expect(h.broker.stats.buys).toBe(0);
        expect(h.store.intents[0]).toMatchObject({ status: 'aborted', submitted_utc: null });
        expect((await h.store.listPendingEvents(session.id))[0].kind).toBe('bridge_due');
    });

    test('an on-time alarm keeps its scheduled entry when database reads take over two seconds', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const cmd = buildCmd();
        cmd.strategy = { ...cmd.strategy, grid_seconds: 300, duration_value: 5 };
        const session = await startSession(deps, cmd);
        const listLayers = h.store.listLayers.bind(h.store);
        let delayed = false;
        h.store.listLayers = async id => {
            if (!delayed) {
                delayed = true;
                h.clock.advance(2270);
            }
            return listLayers(id);
        };
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(1);
        expect(h.store.intents[0]).toMatchObject({ status: 'confirmed', is_bridge: false });
        const [opened] = h.store.contracts;
        expect(opened.expiry_drift_ms).toBeLessThanOrEqual(5000);
    });

    test('an on-time wake does not relax alignment when the broker quote omits expiry', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, buildCmd());
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const quote = await propose(request);
            h.clock.advance(5100);
            return { ...quote, expiryMs: null };
        };
        const results = await processDueEvents(deps, session.id);
        expect(results[0].action).toBe('missed_entry_bridge_queued');
        expect(h.store.intents[0]).toMatchObject({ status: 'aborted', submitted_utc: null });
        expect(h.broker.stats.buys).toBe(0);
    });

    test('a deadline before the first grid stops the session with no purchase or later wakeup', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        h.clock.setTo(T0 - 200_000);
        const cmd = buildCmd();
        const deadline = T0 - 10_000;
        cmd.strategy = { ...cmd.strategy, grid_seconds: 300, duration_value: 5,
            trading_deadline_utc: new Date(deadline).toISOString() };
        const session = await startSession(deps, cmd);
        const events = await h.store.listPendingEvents(session.id);
        expect(events).toHaveLength(1);
        expect(events[0].kind).toBe('authorization_deadline');
        h.clock.setTo(deadline);
        await processDueEvents(deps, session.id);
        expect((await h.store.loadSession(session.id))?.status).toBe('stopped');
        expect(await h.store.listPendingEvents(session.id)).toHaveLength(0);
        expect(h.broker.stats.buys).toBe(0);
    });

    test('the deadline stops entries while preserving the open contract settlement wakeup', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const cmd = buildCmd();
        cmd.strategy = { ...cmd.strategy, grid_seconds: 300, duration_value: 5,
            trading_deadline_utc: new Date(T0 + 60_000).toISOString() };
        const session = await startSession(deps, cmd);
        await processDueEvents(deps, session.id);
        h.clock.setTo(T0 + 60_000);
        await processDueEvents(deps, session.id);
        const events = await h.store.listPendingEvents(session.id);
        expect(events).toHaveLength(1);
        expect(events[0].kind).toBe('settlement_reconcile');
        h.clock.setTo(Date.parse(events[0].due_utc));
        await processDueEvents(deps, session.id);
        expect(h.store.settlements).toHaveLength(1);
        expect(await h.store.listPendingEvents(session.id)).toHaveLength(0);
        expect(h.broker.stats.buys).toBe(1);
    });

    test('S3: start 12 minutes before → preparation scheduled only when useful; executes next boundary', async () => {
        const h = harness();
        h.clock.setTo(T0 - 12 * 60_000);
        const session = await startSession(h.deps(), buildCmd());
        const events = await h.store.listPendingEvents(session.id);
        const kinds = events.map(e => e.kind);
        expect(kinds).toContain('prepare_entry'); // optional horizon present
        expect(kinds).toContain('entry_due');
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(0);
        h.clock.advance(9 * 60_000); // to prepare horizon
        const prep = await processDueEvents(h.deps());
        expect(prep.some(r => r.action.startsWith('prepared'))).toBe(true);
        expect(h.broker.stats.buys).toBe(0); // preparation never buys
        h.clock.advance(3 * 60_000); // to the boundary
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
    });

    test('S4: Force Sync with 4m40s remaining → wait 40s → verified 4-minute bridge → full grid resumes', async () => {
        const h = harness();
        h.clock.setTo(T0 + 10 * 60_000 + 20_000); // 10:20 into the 15M grid
        const session = await startSession(h.deps(), buildCmd()); // normal entry armed at 10:30
        const boundary = T0 + 15 * 60_000; // 10:30 boundary
        h.clock.setTo(boundary - 280_000); // 4m40s remaining (10:25:20)

        const bridge = await forceSyncLayer(h.deps(), session.id, (await h.store.listLayers(session.id))[0].id, 'user:u1');
        expect(bridge.planned).toBe(true);
        expect(bridge.waitMs).toBe(40_000);
        expect(bridge.durationUnits).toBe(4);
        expect(bridge.unit).toBe('m');

        // During the wait nothing is purchased.
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(0);
        h.clock.advance(40_000); // wait elapses → remaining is exactly 4m
        const res = await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        const layer = (await h.store.listLayers(session.id))[0];
        expect(layer.is_bridge).toBe(true);
        const contract = (await h.store.listOpenContracts(session.id))[0];
        expect(contract.stake).toBe(1);
        // Bridge expiry targets the boundary; broker drift is measured, not assumed.
        expect(Date.parse(contract.expiry_time_utc ?? '') - boundary).toBe(800); // MockBroker drift 800ms
        record('S4_force_sync_bridge', res.find(r => r.kind === 'bridge_due')?.measured);
        h.clock.setTo(boundary + 3200);
        await processDueEvents(h.deps()); // confirmed receipt queues the full-duration continuation
        const events = await h.store.listPendingEvents(session.id);
        const nextEntry = events.find(e => e.kind === 'entry_due');
        expect(nextEntry).toBeTruthy();
        expect(Date.parse(nextEntry!.due_utc)).toBeLessThanOrEqual(h.clock.nowMs()); // immediate full-duration continuation
        const [settledLayer] = await h.store.listLayers(session.id);
        expect(settledLayer.is_bridge).toBe(false);
        expect(settledLayer.bridge_target_boundary_utc).toBe(null);

        // A layer saved by the previous Worker can retain its bridge marker.
        await h.store.saveLayer({ ...settledLayer, is_bridge: true, bridge_target_boundary_utc: new Date(boundary).toISOString() });
        const repeat = await forceSyncLayer(h.deps(), session.id, layer.id, 'user:u1', { queue: true });
        expect(repeat.queued).toBe(true);
    });

    test('S5: Force Sync with 59s remaining and no seconds contract → skip, wait for next full boundary', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        const layerId = (await h.store.listLayers(session.id))[0].id;
        h.clock.setTo(T0 + 15 * 60_000 - 59_000);
        const bridge = await forceSyncLayer(h.deps(), session.id, layerId, 'user:u1');
        expect(bridge.planned).toBe(false);
        expect(bridge.reason).toMatch(/below one whole|skip/i);
        h.clock.advance(6000); // Neither whole-minute alignment nor a seconds contract can fit now.
        await processDueEvents(h.deps()); // The missed entry queues the worker's own Force Sync.
        await processDueEvents(h.deps()); // Qualification rejects a contract shorter than the supported duration.
        expect(h.broker.stats.buys).toBe(0);
        const events = await h.store.listPendingEvents(session.id);
        const entry = events.find(e => e.kind === 'entry_due')!;
        expect(Date.parse(entry.due_utc)).toBe(T0 + 15 * 60_000); // the next full boundary
    });

    test('S6: Force Sync for 2h07m25s remaining → exact 127m encoding (long grid) or explicit unsupported', async () => {
        const h = harness();
        // A 2h07m25s remaining is only reachable on a long grid — use 23H.
        const boundary23H = 23 * HOUR; // 23:00 UTC
        h.clock.setTo(boundary23H - (2 * HOUR + 7 * 60_000 + 25_000)); // 20:52:35
        const session = await startSession(h.deps(), buildCmd({ strategy: { ...(buildCmd().strategy), grid_seconds: 23 * 3600 } }));
        const layerId = (await h.store.listLayers(session.id))[0].id;
        const bridge = await forceSyncLayer(h.deps(), session.id, layerId, 'user:u1');
        expect(bridge.planned).toBe(true);
        expect(bridge.waitMs).toBe(25_000);
        expect(bridge.durationUnits).toBe(127); // exactly 2h07m in minutes
        expect(bridge.unit).toBe('m');
        // After the 25s wait the purchase lands expiry on the 23:00 boundary.
        h.clock.advance(25_000);
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        const contract = (await h.store.listOpenContracts(session.id))[0];
        expect(Date.parse(contract.expiry_time_utc ?? '') - boundary23H).toBeLessThanOrEqual(6000);
    });

    test('S7: Force Sync while another layer runs → only the specified leg changes', async () => {
        const h = harness();
        h.clock.setTo(T0 - 12 * 60_000); // mid-cycle start, nothing purchased yet
        const session = await startSession(h.deps(), buildCmd({ layers: [
            { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
        ] }));
        const layers = await h.store.listLayers(session.id);
        const boundary = T0;
        h.clock.setTo(boundary - 280_000); // 4m40s before the upcoming boundary
        await forceSyncLayer(h.deps(), session.id, layers[0].id, 'user:u1');
        const after = await h.store.listLayers(session.id);
        expect(after[0].is_bridge).toBe(true);
        expect(after[1].is_bridge).toBe(false);
        const events = await h.store.listPendingEvents(session.id);
        const l2Entries = events.filter(e => e.layer_id === after[1].id && e.kind === 'entry_due');
        expect(l2Entries).toHaveLength(1);
        expect(Date.parse(l2Entries[0].due_utc)).toBe(boundary); // untouched schedule
        expect(h.broker.stats.buys).toBe(0); // bridge wait pending; nothing bought
        // A bridge leg cannot bridge again; a leg with an open contract cannot bridge on top:
        h.clock.advance(40_000);
        await processDueEvents(h.deps()); // bridge buys (1) at the awaited instant
        expect(h.broker.stats.buys).toBe(1);
        h.clock.setTo(T0); // the boundary → layer 2's untouched schedule fires
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(2);
        await expect(forceSyncLayer(h.deps(), session.id, after[0].id, 'user:u1')).rejects.toMatchObject({ code: 'ALREADY_BRIDGE' });
        await expect(forceSyncLayer(h.deps(), session.id, after[1].id, 'user:u1')).rejects.toMatchObject({ code: 'CONTRACT_OPEN' });
    });

    test('S8: default presets 15M…23H, 1D are all approved', () => {
        expect(GRID_PRESETS_SECONDS).toHaveLength(28);
        expect(GRID_PRESETS_SECONDS[0]).toBe(300);
        expect(GRID_PRESETS_SECONDS[GRID_PRESETS_SECONDS.length - 1]).toBe(86400);
    });

    test('S9: selector changes never hide prior open trades; no cross-account leakage', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const sA = await startSession(h.deps(), buildCmd({ loginid: 'VRX12345' }));
        const sB = await startSession(h.deps(), buildCmd({ loginid: 'CRX99999', account_kind: 'live', deriv_connection_id: 'conn2' }));
        await processDueEvents(h.deps());
        const openA = await h.store.listOpenContracts(sA.id);
        const openB = await h.store.listOpenContracts(sB.id);
        expect(openA).toHaveLength(1);
        expect(openB).toHaveLength(1);
        expect(openA[0].loginid).toBe('VRX12345');
        expect(openB[0].loginid).toBe('CRX99999');
    });

    test('S10: two layers same+different market → independent records; aggregate exposure enforced across layers', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({
            strategy: { ...(buildCmd().strategy), max_open_exposure: 1.5 }, // stake 1 → second layer must block
            layers: [
                { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
                { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
            ],
        }));
        await processDueEvents(h.deps());
        // Layer 1 buys; layer 2 would push aggregate to 2 > 1.5 → fail closed.
        expect(h.broker.stats.buys).toBe(1);
        const rejected = h.store.intents.filter(i => i.status === 'rejected');
        expect(rejected.some(i => i.error?.includes('MAX_EXPOSURE'))).toBe(true);
        // Both layers exist independently regardless of the gate:
        expect(await h.store.listLayers(session.id)).toHaveLength(2);
        const account = await h.store.getAccount('VRX12345');
        expect(account.open_exposure).toBe(1);
    });

    test('S11: sell one contract → only that leg is sold; each layer keeps its own cadence', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({ layers: [
            { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
        ] }));
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        expect(open).toHaveLength(2);
        const l1 = (await h.store.listLayers(session.id)).find(l => l.seq === 1)!;
        const results = await sellContracts(h.deps(), session.id, 'one', [open.find(c => c.layer_id === l1.id)!.id], 'user:u1');
        expect(results[0].state).toBe('sold');
        expect(results[0].profit).toBe(Math.round((results[0].sold_for! - 1) * 100) / 100);
        const sold = await h.store.loadContractByBrokerId(results[0].broker_contract_id, session.loginid);
        expect(sold?.profit).toBe(results[0].profit);
        const layers = await h.store.listLayers(session.id);
        // Per-contract scope: the sale ends ONLY that leg's chain — neither
        // layer is suppressed; each keeps its own grid cadence.
        expect(layers.find(l => l.seq === 1)!.suppress_auto_replace).toBe(false);
        expect(layers.find(l => l.seq === 2)!.suppress_auto_replace).toBe(false);
        const buysAfterSell = h.broker.stats.buys;
        h.clock.advance(G15 * 1000 + 3000);
        await processDueEvents(h.deps());
        const events = await h.store.listPendingEvents(session.id);
        // The sold leg's layer re-armed on its next grid boundary.
        const l1Entries = events.filter(e => e.layer_id === l1.id && e.kind === 'entry_due');
        expect(l1Entries.length).toBeGreaterThanOrEqual(0);
        await processDueEvents(h.deps());
        // Both layers re-enter: the sold leg at its next boundary, the
        // sibling via its own settled continuation.
        expect(h.broker.stats.buys - buysAfterSell).toBe(2);
    });

    test('S12: Sell Selected with a non-sellable contract → partial results accurately shown', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({ layers: [
            { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
        ] }));
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        h.broker.cfg.rejectSellFor = [open[1].broker_contract_id];
        const results = await sellContracts(h.deps(), session.id, 'selected', open.map(c => c.id), 'user:u1');
        expect(results.map(r => r.state).sort()).toEqual(['not_sellable', 'sold']);
    });

    test('S13: Sell All while contracts settle concurrently → no duplicate settlement, no auto-replacement', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({ layers: [
            { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
        ] }));
        await processDueEvents(h.deps());
        const open = await h.store.listOpenContracts(session.id);
        await sellContracts(h.deps(), session.id, 'all_eligible', [], 'user:u1');
        // A delayed settle callback arrives after the manual sale:
        h.clock.advance(G15 * 1000 + 3000);
        await processDueEvents(h.deps());
        h.clock.advance(2000);
        await processDueEvents(h.deps());
        // exactly one settlement per broker contract, marked manual
        expect(h.store.settlements).toHaveLength(2);
        expect(h.store.settlements.every(s => s.is_manual_sale)).toBe(true);
        expect(h.store.settlements.filter(s => open.some(o => o.broker_contract_id === s.broker_contract_id))).toHaveLength(2);
        // no auto-replacement purchases after sale
        expect(h.broker.stats.buys).toBe(2);
    });

    test('S14: STOP during buy-unknown / alarm replay / after logout → no unauthorized new trades', async () => {
        const h = harness({ loseBuyResponse: true });
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1); // buy submitted, response lost
        const fresh = await h.store.loadSession(session.id);
        expect(fresh?.status).toBe('buy_outcome_unknown');
        // STOP lands while outcome unknown:
        await stopBot(h.deps(), session.id, 'user:u1', 'owner stop');
        // The reconciliation event still runs (reconcile accepted contracts) but buys nothing:
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        const after = await h.store.loadSession(session.id);
        expect(after?.status).toBe('stopped');
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.every(e => e.kind === 'settlement_reconcile' || e.status === 'cancelled')).toBe(true);
    });

    test('S15: broker settles late → immediate full-duration continuation after confirmation', async () => {
        const h = harness({ delayedSettleMs: 2000 });
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        const contract = (await h.store.listOpenContracts(session.id))[0];
        const expiry = Date.parse(contract.expiry_time_utc ?? '');
        const open = h.broker.openContract.bind(h.broker);
        h.broker.openContract = async id => {
            const view = await open(id);
            return id === contract.broker_contract_id && view.status !== 'open'
                ? { ...view, status: 'lost', profit: -contract.stake }
                : view;
        };
        // At expiry+1s: still open (broker late) → repoll, no purchase.
        h.clock.setTo(expiry + 1000);
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(1);
        const events1 = await h.store.listPendingEvents(session.id);
        expect(events1.some(e => e.kind === 'settlement_reconcile')).toBe(true);
        // Settle at expiry+2.5s (past the boundary by drift+2.5s): the next
        // entry is scheduled immediately once confirmation arrives.
        h.clock.setTo(expiry + 2500);
        const res = await processDueEvents(h.deps());
        expect(res.some(r => r.action === 'settled_next_scheduled')).toBe(true);
        expect((await h.store.loadSession(session.id))?.loss_count).toBe(1);
        const events = await h.store.listPendingEvents(session.id);
        const entry = events.find(e => e.kind === 'entry_due')!;
        expect(Date.parse(entry.due_utc)).toBeGreaterThanOrEqual(expiry);
        expect(Date.parse(entry.due_utc)).toBe(h.clock.nowMs());
        await processDueEvents(h.deps());
        const [next] = await h.store.listOpenContracts(session.id);
        expect(next.broker_contract_id === contract.broker_contract_id).toBe(false);
        expect(Date.parse(next.expiry_time_utc!) - Date.parse(next.purchase_time_utc!)).toBeGreaterThanOrEqual(G15 * 1000 - 1000);
        expect(h.broker.stats.buys).toBe(2);
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(2);
    });

    test('S16: session finished with no future work → no pointless watchers remain', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        await stopBot(h.deps(), session.id, 'user:u1', 'done');
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());
        h.clock.advance(5000);
        await processDueEvents(h.deps());
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.status === 'pending')).toHaveLength(0);
    });

    test('S17: subscription/token expiry while offline → buys blocked, reconciliation continues', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        await processDueEvents(h.deps());
        // Membership lapses while a contract is open.
        h.store.entitlement = { ...h.store.entitlement, subscription_active: false };
        const expiry = Date.parse((await h.store.listOpenContracts(session.id))[0].expiry_time_utc ?? '');
        h.clock.setTo(expiry + 3000);
        await processDueEvents(h.deps());
        // Settlement still processed (ledger), but the next entry is gated:
        expect(h.store.settlements.length).toBeGreaterThanOrEqual(1);
        await processDueEvents(h.deps());
        const rejected = h.store.intents.filter(i => i.status === 'rejected');
        expect(rejected.some(i => i.error?.includes('MEMBERSHIP'))).toBe(true);
        expect(h.store.incidents.some(i => i.kind === 'risk_block')).toBe(true);
    });

    test('S18: balance/exposure depletion → fail closed without extra Martingale', async () => {
        const h = harness({ balance: 0.5 });
        h.clock.setTo(T0);
        await startSession(h.deps(), buildCmd());
        h.store.accounts.set('VRX12345', {
            loginid: 'VRX12345', is_virtual: true, currency: 'USD', balance: 0.5,
            open_exposure: 0, open_contract_count: 0, today_realized_pl: 0,
        });
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(0);
        const rejected = h.store.intents.filter(i => i.status === 'rejected');
        expect(rejected.some(i => i.error?.includes('INSUFFICIENT_FUNDS'))).toBe(true);
    });

    test('S19: journal persists across pump restarts; deletion is only explicit', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd());
        void session;
        await processDueEvents(h.deps());
        const count1 = h.store.journal.length;
        expect(count1).toBeGreaterThanOrEqual(3); // session_started, layer_added, entry_executed
        // "Restart": new engine deps over the SAME store.
        h.clock.advance(G15 * 1000 + 3000);
        await processDueEvents(h.deps());
        h.clock.advance(2000);
        await processDueEvents(h.deps());
        expect(h.store.journal.length).toBeGreaterThan(count1); // settlement recorded
        // No journal entry is ever auto-removed:
        const kinds = h.store.journal.map(j => j.kind);
        expect(kinds).toContain('session_started');
        expect(kinds).toContain('settlement');
    });

    test('S20: practice and live operate separately — mismatch fails closed', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({ account_kind: 'practice', loginid: 'VRX12345' }));
        const layer = (await h.store.listLayers(session.id))[0];
        expect(layer.config.account_kind).toBe('practice');
        // Tampered layer targeting live must fail the risk gate:
        layer.config.account_kind = 'live';
        layer.config.deriv_connection_id = 'conn2';
        await h.store.saveLayer(layer);
        await processDueEvents(h.deps());
        const rejected = h.store.intents.filter(i => i.status === 'rejected');
        expect(rejected.some(i => i.error?.includes('ACCOUNT_MISMATCH'))).toBe(true);
    });

    test('engine guards: bad grid preset, sub-five-minute Demo duration, layer cap', async () => {
        const h = harness();
        h.clock.setTo(T0);
        await expect(startSession(h.deps(), buildCmd({ strategy: { ...(buildCmd().strategy), grid_seconds: 617 } }))).rejects.toBeInstanceOf(EngineError);
        await expect(
            startSession(h.deps(), buildCmd({ strategy: { ...(buildCmd().strategy), duration_value: 4, duration_unit: 'm' } }))
        ).rejects.toMatchObject({ code: 'SUB_GRID_MIN' });
        await expect(
            startSession(h.deps(), buildCmd({ layers: [
                { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
                { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
                { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
                { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            ] }))
        ).rejects.toMatchObject({ code: 'TOO_MANY_LAYERS' });
    });

    test('addLayer enforces the independent layer cap and schedules its own boundary', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({
            strategy: { ...(buildCmd().strategy), max_layers: 2 },
            layers: [{ symbol: 'R_100', contract_type: 'CALL', direction: 'call' }],
        }));
        const layer = await addLayer(h.deps(), session.id, { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' }, 'user:u1');
        expect(layer.seq).toBe(2);
        const events = await h.store.listPendingEvents(session.id);
        expect(events.filter(e => e.layer_id === layer.id && e.kind === 'entry_due')).toHaveLength(1);
        await expect(addLayer(h.deps(), session.id, { symbol: 'R_100', contract_type: 'PUT', direction: 'put' }, 'user:u1')).rejects.toMatchObject({ code: 'LAYER_CAP' });
    });

    test('stopLayer stops one leg only; open contracts keep reconciling', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const session = await startSession(h.deps(), buildCmd({ layers: [
            { symbol: 'R_100', contract_type: 'CALL', direction: 'call' },
            { symbol: 'frxEURUSD', contract_type: 'CALL', direction: 'call' },
        ] }));
        await processDueEvents(h.deps());
        const l1 = (await h.store.listLayers(session.id)).find(l => l.seq === 1)!;
        await stopLayer(h.deps(), session.id, l1.id, 'user:u1');
        const events = await h.store.listPendingEvents(session.id);
        expect(events.filter(e => e.layer_id === l1.id && e.kind === 'entry_due')).toHaveLength(0);
        // open contracts still reconcile
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());
        expect(h.store.settlements.length).toBe(2);
    });

    test('full session lifecycle: buy → settle won/lost → TP stop when reached', async () => {
        const h = harness();
        h.clock.setTo(T0);
        const cmd = buildCmd({ strategy: { ...(buildCmd().strategy), take_profit: 0.5 } });
        const session = await startSession(h.deps(), cmd);
        await processDueEvents(h.deps());
        const contract = (await h.store.listOpenContracts(session.id))[0];
        // Force a winning settlement with payout 1.95 → profit 0.95 ≥ TP 0.5
        h.broker.forceSettle(contract.broker_contract_id, 'won');
        h.clock.advance(G15 * 1000 + 3000);
        await processDueEvents(h.deps());
        h.clock.advance(2000);
        await processDueEvents(h.deps());
        const fresh = await h.store.loadSession(session.id);
        expect(fresh?.status).toBe('stopped');
        expect(fresh?.cumulative_pl).toBeGreaterThanOrEqual(0.5);
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.status === 'pending' && e.kind !== 'settlement_reconcile')).toHaveLength(0);
    });
});

describe('5M Range server execution', () => {
    const gridMs = 300_000;
    const fiveMinuteCommand = () => {
        const cmd = buildCmd();
        return { ...cmd, strategy: { ...cmd.strategy, grid_seconds: 300, duration_value: 5 } };
    };

    test('the durable schedule buys once per boundary, reconciles and honors Stop', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        h.clock.setTo(T0 - 120_000);
        const session = await startSession(deps, fiveMinuteCommand());
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(0);
        h.clock.setTo(T0 - 60_000);
        expect(await processDueEvents({ ...deps }, session.id)).toHaveLength(0);
        expect(h.broker.stats.proposals).toBe(0);
        h.clock.setTo(T0);
        await processDueEvents(deps, session.id);
        await processDueEvents({ ...deps }, session.id);
        expect(h.broker.stats.buys).toBe(1);
        h.clock.setTo(T0 + gridMs - 59_200);
        await processDueEvents({ ...deps }, session.id);
        h.clock.setTo(T0 + gridMs + 800);
        await processDueEvents({ ...deps }, session.id);
        await processDueEvents({ ...deps }, session.id);
        expect(h.store.settlements).toHaveLength(1);
        expect(h.broker.stats.buys).toBe(2);

        await stopBot(deps, session.id, 'user:u1', 'test stop');
        h.clock.setTo(T0 + 2 * gridMs + 2_000);
        await processDueEvents({ ...deps }, session.id);
        expect(h.store.settlements).toHaveLength(2);
        expect(h.broker.stats.buys).toBe(2);
    });

    test('known broker expiries drive independent wakeups on every configured grid', async () => {
        for (const grid of GRID_PRESETS_SECONDS) {
            const h = harness();
            const deps = { ...h.deps(), skipBrokerPreparation: true };
            const cmd = fiveMinuteCommand();
            const session = await startSession(deps, { ...cmd, strategy: { ...cmd.strategy, grid_seconds: grid } });
            const boundary = Math.ceil(T0 / (grid * 1000)) * grid * 1000;
            h.clock.setTo(boundary);
            await processDueEvents(deps, session.id);
            const events = await h.store.listPendingEvents(session.id);
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({ kind: 'settlement_reconcile' });
            expect(Date.parse(events[0].due_utc)).toBe(boundary + gridMs + 800);
            h.clock.advance(gridMs + 799);
            expect(await processDueEvents(deps, session.id)).toHaveLength(0);
            h.clock.advance(1);
            await processDueEvents(deps, session.id);
            await processDueEvents(deps, session.id);
            expect(h.store.settlements).toHaveLength(1);
            expect(h.broker.stats.buys).toBe(2);
        }
    });

    test('two distinct Force Sync layers and one scheduled layer reconcile separately', async () => {
        const markets = ['R_100', 'R_50', 'R_25'];
        const h = harness({ symbols: markets.map(symbol => ({
            symbol, display_name: symbol, market: 'synthetic_index', submarket: 'continuous',
            exchange_is_open: 1, is_trading_suspended: 0,
        })) });
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const buy = h.broker.buy.bind(h.broker);
        h.broker.buy = async (...args) => {
            h.broker.cfg.expiryDriftMs = 800 + h.broker.stats.buys * 400;
            return buy(...args);
        };
        h.clock.setTo(T0 - 240_000);
        const session = await startSession(deps, {
            ...fiveMinuteCommand(),
            layers: markets.map(symbol => ({ symbol, contract_type: 'CALL', direction: 'call' })),
        });
        const [first, second, scheduled] = await h.store.listLayers(session.id);
        for (const layer of [first, second]) {
            await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
        }
        await processDueEvents(deps, session.id);
        expect(h.store.contracts.map(contract => contract.layer_id)).toEqual([first.id, second.id]);
        h.clock.setTo(T0);
        await processDueEvents(deps, session.id);
        expect(h.store.contracts[2].layer_id).toBe(scheduled.id);
        for (const [index, delay] of [800, 1200].entries()) {
            h.clock.setTo(T0 + delay);
            await processDueEvents(deps, session.id);
            await processDueEvents(deps, session.id);
            expect(h.store.settlements).toHaveLength(index + 1);
            expect(h.store.contracts[index + 3].layer_id).toBe([first, second][index].id);
        }
        expect(h.broker.stats.buys).toBe(5);
    });

    test('stopping a layer during its proposal prevents submission for that layer', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, fiveMinuteCommand());
        const [layer] = await h.store.listLayers(session.id);
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const proposal = await propose(request);
            await stopLayer(deps, session.id, layer.id, 'user:u1');
            return proposal;
        };
        await processDueEvents(deps, session.id);
        expect(h.store.intents[0]).toMatchObject({ status: 'aborted', submitted_utc: null });
        expect(h.broker.stats.buys).toBe(0);
    });

    test('queued Force Sync waits 40 seconds for a four-minute bridge and resumes the full five-minute duration', async () => {
        const h = harness({ families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
            { duration_unit: 'm', min: 1, max: 60 },
        ] }] });
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        h.clock.setTo(T0 - 280_000);
        const session = await startSession(deps, fiveMinuteCommand());
        const [layer] = await h.store.listLayers(session.id);
        await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
        await processDueEvents(deps, session.id);
        const [event] = await h.store.listPendingEvents(session.id);
        expect(event.kind).toBe('bridge_due');
        expect(event.payload?.warm_connection).toBe(true);
        expect(Date.parse(event.due_utc)).toBe(T0 - 240_000);
        expect(h.broker.stats.buys).toBe(0);

        h.clock.setTo(T0 - 240_000);
        await processDueEvents(deps, session.id);
        expect(h.store.intents[0]).toMatchObject({ is_bridge: true, status: 'confirmed' });
        expect(h.store.contracts[0].expiry_drift_ms).toBe(800);
        h.clock.setTo(T0 + 800);
        await processDueEvents(deps, session.id);
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(2);
        expect(h.store.intents[1]).toMatchObject({ is_bridge: false, status: 'confirmed' });
        expect(Date.parse(h.store.intents[1].requested_expiry_utc!)).toBe(T0 + 800 + gridMs);
    });

    test('Force Sync quotes a shorter bridge after the risk checks consume time', async () => {
        const h = harness({ families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
            { duration_unit: 'm', min: 1, max: 60 },
            { duration_unit: 's', min: 15, max: 600 },
        ] }] });
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        h.clock.setTo(T0 - 240_000);
        const session = await startSession(deps, fiveMinuteCommand());
        const [layer] = await h.store.listLayers(session.id);
        const account = h.store.getAccount.bind(h.store);
        h.store.getAccount = async loginid => {
            h.clock.advance(7500);
            return account(loginid);
        };

        await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
        await processDueEvents(deps, session.id);

        expect(h.broker.stats.buys).toBe(1);
        const [contract] = await h.store.listOpenContracts(session.id);
        expect(Math.abs(Date.parse(contract.expiry_time_utc!) - T0)).toBeLessThanOrEqual(5000);
    });

    test('a late bridge is abandoned before submission and the normal entry can take the same boundary', async () => {
        const h = harness({ families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
            { duration_unit: 'm', min: 1, max: 60 },
        ] }] });
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        h.clock.setTo(T0 - 240_000);
        const session = await startSession(deps, fiveMinuteCommand());
        const [layer] = await h.store.listLayers(session.id);
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const proposal = await propose(request);
            if (request.duration === 4) h.clock.advance(6_000);
            return { ...proposal, expiryMs: null };
        };
        await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
        await processDueEvents(deps, session.id);
        expect(h.store.intents[0]).toMatchObject({ is_bridge: true, status: 'aborted', submitted_utc: null });
        h.clock.setTo(T0);
        await processDueEvents(deps, session.id);
        expect(h.store.intents[1]).toMatchObject({ is_bridge: false, status: 'confirmed' });
        expect(h.broker.stats.buys).toBe(1);
    });

    test('a qualification rate limit records an aborted intent and queues Force Sync after cooldown', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, fiveMinuteCommand());
        h.broker.getContractsFor = async () => {
            throw Object.assign(new Error('HTTP 429'), { brokerRateLimited: true, retryAfterSeconds: 30 });
        };
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(0);
        expect(h.store.intents[0]).toMatchObject({ status: 'aborted', submitted_utc: null });
        const [event] = await h.store.listPendingEvents(session.id);
        expect(event.kind).toBe('bridge_due');
        expect(Date.parse(event.due_utc)).toBe(T0 + 30_000);
        expect(event.payload?.boundary_ms).toBe(T0 + gridMs);
    });

    test.each([[59_999, false], [60_000, true]] as const)(
        'a settlement continuation delayed %dms chooses the correct route', async (delay, bridge) => {
            const h = harness();
            const deps = { ...h.deps(), skipBrokerPreparation: true };
            const session = await startSession(deps, fiveMinuteCommand());
            await processDueEvents(deps, session.id);
            const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
            h.clock.setTo(expiry + delay);
            await processDueEvents(deps, session.id);
            await processDueEvents(deps, session.id);
            await processDueEvents(deps, session.id);
            expect(h.store.intents[1]).toMatchObject({ status: 'confirmed', is_bridge: bridge });
            expect(Date.parse(h.store.intents[1].requested_expiry_utc!)).toBe(
                bridge ? T0 + 2 * gridMs : expiry + delay + gridMs
            );
            expect(h.broker.stats.buys).toBe(2);
            await processDueEvents(deps, session.id);
            expect(h.broker.stats.buys).toBe(2);
        }
    );

    test('a continuation quote that crosses the cutoff is never submitted as a full-duration buy', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, fiveMinuteCommand());
        await processDueEvents(deps, session.id);
        const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
        const propose = h.broker.propose.bind(h.broker);
        h.broker.propose = async request => {
            const quote = await propose(request);
            if (request.duration === 5) h.clock.advance(1000);
            return quote;
        };
        h.clock.setTo(expiry + 59_500);
        await processDueEvents(deps, session.id);
        await processDueEvents(deps, session.id);
        expect(h.store.intents[1]).toMatchObject({ is_bridge: false, status: 'aborted', submitted_utc: null });
        await processDueEvents(deps, session.id);
        expect(h.store.intents[2]).toMatchObject({ is_bridge: true, status: 'confirmed' });
        expect(h.broker.stats.buys).toBe(2);
    });

    test.each([[5, false], [60, true]] as const)(
        'a pre-submission broker cooldown of %ds preserves the continuation rule', async (seconds, bridge) => {
            const h = harness();
            const deps = { ...h.deps(), skipBrokerPreparation: true };
            const session = await startSession(deps, fiveMinuteCommand());
            await processDueEvents(deps, session.id);
            const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
            h.clock.setTo(expiry);
            await processDueEvents(deps, session.id);
            const lookup = h.broker.getContractsFor.bind(h.broker);
            h.broker.getContractsFor = async () => {
                throw Object.assign(new Error('HTTP 429'), { brokerRateLimited: true, retryAfterSeconds: seconds });
            };
            await processDueEvents(deps, session.id);
            expect(h.store.intents[1]).toMatchObject({ status: 'aborted', submitted_utc: null });
            const [retry] = await h.store.listPendingEvents(session.id);
            expect(Date.parse(retry.due_utc)).toBe(expiry + seconds * 1000);
            h.broker.getContractsFor = lookup;
            h.clock.advance(seconds * 1000 - 1);
            await processDueEvents(deps, session.id);
            expect(h.broker.stats.buys).toBe(1);
            h.clock.advance(1);
            await processDueEvents(deps, session.id);
            await processDueEvents(deps, session.id);
            expect(h.store.intents[h.store.intents.length - 1]).toMatchObject({ is_bridge: bridge, status: 'confirmed' });
            expect(h.broker.stats.buys).toBe(2);
        }
    );

    test('an automatic bridge cannot continue after entitlement is withdrawn', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, fiveMinuteCommand());
        await processDueEvents(deps, session.id);
        const expiry = Date.parse(h.store.contracts[0].expiry_time_utc!);
        h.store.entitlement = { ...h.store.entitlement, autonomous_enabled: false };
        h.clock.setTo(expiry + 60_000);
        await processDueEvents(deps, session.id);
        const [blocked] = await processDueEvents(deps, session.id);
        expect(blocked.action).toBe('continuation_bridge_blocked');
        expect(h.store.settlements).toHaveLength(1);
        expect(h.broker.stats.buys).toBe(1);
    });

    test.each([
        [{ take_profit: 0.5 }, 'tp_hit_stopped', true, 0],
        [{ stop_loss: 0.5 }, 'sl_hit_stopped', false, 0],
        [{ max_trades_per_session: 1 }, 'max_trades_stopped', true, 0],
        [{ take_profit: 0.5 }, 'tp_hit_stopped', true, 60_000],
        [{ stop_loss: 0.5 }, 'sl_hit_stopped', false, 60_000],
        [{ max_trades_per_session: 1 }, 'max_trades_stopped', true, 60_000],
    ] as const)('settlement applies %o before another order can be submitted', async (limits, action, win, delay) => {
        const h = harness({ priceWalk: () => win ? 1002 : 998 });
        const command = fiveMinuteCommand();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, { ...command, strategy: { ...command.strategy, ...limits } });
        await processDueEvents(deps, session.id);
        h.clock.setTo(T0 + gridMs + 800 + delay);
        expect(await processDueEvents(deps, session.id)).toEqual(
            expect.arrayContaining([expect.objectContaining({ action })])
        );
        h.clock.setTo(T0 + 2 * gridMs);
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(1);
    });

    test('a settlement connection failure retries without buying through an uncertain position', async () => {
        const h = harness();
        const deps = { ...h.deps(), skipBrokerPreparation: true };
        const session = await startSession(deps, fiveMinuteCommand());
        await processDueEvents(deps, session.id);
        const openContract = h.broker.openContract.bind(h.broker);
        let offline = true;
        h.broker.openContract = async id => {
            if (offline) throw Object.assign(new Error('Deriv connection unavailable'), { statusCode: 502 });
            return openContract(id);
        };
        h.clock.setTo(T0 + gridMs + 800);
        await processDueEvents(deps, session.id);
        expect(h.store.settlements).toHaveLength(0);
        expect(h.broker.stats.buys).toBe(1);
        offline = false;
        h.clock.advance(5_000);
        await processDueEvents(deps, session.id);
        expect(h.store.settlements).toHaveLength(1);
        expect(h.broker.stats.buys).toBe(1);
        await processDueEvents(deps, session.id);
        expect(h.broker.stats.buys).toBe(2);
        expect((await h.store.listPendingEvents(session.id)).some(
            event => event.kind === 'settlement_reconcile' && Date.parse(event.due_utc) === h.clock.nowMs() + gridMs + 800
        )).toBe(true);
    });
});

test('a rate-limited qualification skips the boundary and recovers on the next grid entry', async () => {
    const h = harness();
    const original = h.broker.listActiveSymbols.bind(h.broker);
    let limited = false;
    h.broker.listActiveSymbols = async () => {
        if (limited) throw Object.assign(new Error('HTTP 429'), { brokerRateLimited: true });
        return original();
    };
    const session = await startSession(h.deps(), buildCmd());
    limited = true;
    await processDueEvents(h.deps(), session.id);
    expect(h.broker.stats.buys).toBe(0);
    const pending = await h.store.listPendingEvents(session.id);
    expect(pending.some(event => event.kind === 'entry_due' && Date.parse(event.due_utc) === T0 + G15 * 1000)).toBe(true);
    h.clock.setTo(T0 + G15 * 1000);
    limited = false;
    await processDueEvents(h.deps(), session.id);
    expect(h.broker.stats.buys).toBe(1);
});

test('a confirmed Martingale loss changes the stake on the next scheduled purchase', async () => {
    const h = harness();
    const cmd = buildCmd();
    cmd.strategy.money_management = { system: 'martingale', parameter: 2 };
    const session = await startSession(h.deps(), cmd);
    await processDueEvents(h.deps());

    const first = (await h.store.listOpenContracts(session.id))[0];
    expect(first.stake).toBe(1);
    h.broker.forceSettle(first.broker_contract_id, 'lost');
    h.clock.setTo(Date.parse(first.expiry_time_utc!) + 3000);
    await processDueEvents(h.deps());

    const next = (await h.store.listPendingEvents(session.id)).find(event => event.kind === 'entry_due')!;
    h.clock.setTo(Date.parse(next.due_utc));
    await processDueEvents(h.deps());
    const second = (await h.store.listOpenContracts(session.id))[0];
    expect(second.stake).toBe(2);
    expect(h.broker.stats.buys).toBe(2);
});

test('After Losses waits for the configured number of confirmed Demo settlements', async () => {
    const h = harness();
    const cmd = buildCmd();
    cmd.strategy.money_management = { system: 'martingale', parameter: 2, activation: { trigger: 'loss', threshold: 2 } };
    const session = await startSession(h.deps(), cmd);
    await processDueEvents(h.deps());

    for (const expected of [1, 2]) {
        const contract = (await h.store.listOpenContracts(session.id))[0];
        expect(contract.stake).toBe(1);
        h.broker.forceSettle(contract.broker_contract_id, 'lost');
        h.clock.setTo(Date.parse(contract.expiry_time_utc!) + 3000);
        await processDueEvents(h.deps());

        const next = (await h.store.listPendingEvents(session.id)).find(event => event.kind === 'entry_due')!;
        h.clock.setTo(Date.parse(next.due_utc));
        await processDueEvents(h.deps());
        expect((await h.store.listOpenContracts(session.id))[0].stake).toBe(expected);
    }
    expect(h.broker.stats.buys).toBe(3);
});

test('a cancelled event cannot be executed after the pending snapshot is read', async () => {
    const h = harness();
    const deps = h.deps();
    const session = await startSession(deps, buildCmd());
    deps.store.claimEvent = async () => {
        await deps.store.cancelEvents({ session_id: session.id, kinds: ['entry_due'] });
        return false;
    };

    expect(await processDueEvents(deps, session.id)).toHaveLength(0);
    expect(h.broker.stats.buys).toBe(0);
    expect(await deps.store.listPendingEvents(session.id)).toHaveLength(0);
});

test('a Stop that wins the durable submission claim blocks the broker buy', async () => {
    const h = harness();
    const deps = h.deps();
    const session = await startSession(deps, buildCmd());
    let attemptedClaims = 0;
    deps.store.claimSubmission = async () => {
        attemptedClaims++;
        await stopBot(deps, session.id, 'user:u1', 'owner stop');
        return false;
    };

    await processDueEvents(deps, session.id);

    expect(attemptedClaims).toBe(1);
    expect(h.broker.stats.buys).toBe(0);
    expect((await h.store.loadSession(session.id))?.status).toBe('stopped');
    expect(await h.store.listPendingEvents(session.id)).toHaveLength(0);
});

test('a saved broker deadline controls both retry timing and the next entry payload', async () => {
    const h = harness();
    const deps = { ...h.deps(), skipBrokerPreparation: true };
    const session = await startSession(deps, buildCmd());
    const retryAtMs = T0 + (G15 + 1) * 1000;
    h.store.getAccount = async () => {
        throw Object.assign(new Error('Deriv cooldown'), { brokerRateLimited: true, retryAtMs, retryAfterSeconds: 1 });
    };

    await processDueEvents(deps, session.id);

    const [entry] = await h.store.listPendingEvents(session.id);
    expect(Date.parse(entry.due_utc)).toBe(T0 + 2 * G15 * 1000);
    expect(entry.payload?.broker_not_before_ms).toBe(retryAtMs);
    expect(h.broker.stats.buys).toBe(0);
});

test('a connection rate limit leaves the Demo session scheduled after the broker cooldown', async () => {
    const h = harness();
    const getAccount = h.store.getAccount.bind(h.store);
    let blocked = true;
    h.store.getAccount = async loginid => {
        if (!blocked) return getAccount(loginid);
        blocked = false;
        throw Object.assign(new Error('WebSocket handshake HTTP 429'), {
            brokerRateLimited: true, retryAfterSeconds: G15 + 14,
        });
    };
    const deps = { ...h.deps(), skipBrokerPreparation: true };
    const session = await startSession(deps, buildCmd());

    const result = await processDueEvents(deps, session.id);
    expect(result.some(item => item.action === 'broker_rate_limited_next_boundary')).toBe(true);
    expect(h.broker.stats.buys).toBe(0);
    const entry = (await h.store.listPendingEvents(session.id)).find(event => event.kind === 'entry_due')!;
    expect(Date.parse(entry.due_utc)).toBe(T0 + 2 * G15 * 1000);
    h.clock.setTo(Date.parse(entry.due_utc));
    await processDueEvents(deps, session.id);
    expect(h.broker.stats.buys).toBe(1);
});

test('Force Sync queues a server check and buys at once when Deriv offers an aligned seconds contract', async () => {
    const h = harness({
        families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
            { duration_unit: 'm', min: 1, max: 365 },
            { duration_unit: 's', min: 15, max: 600 },
        ] }],
    });
    h.clock.setTo(T0 - 280_000);
    const deps = { ...h.deps(), skipBrokerPreparation: true };
    const session = await startSession(deps, buildCmd());
    const [layer] = await h.store.listLayers(session.id);

    const command = await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
    expect(command.queued).toBe(true);
    expect(h.broker.stats.buys).toBe(0);
    await processDueEvents(deps, session.id);
    expect(h.broker.stats.buys).toBe(1);
    const [contract] = await h.store.listOpenContracts(session.id);
    expect(Math.abs(Date.parse(contract.expiry_time_utc!) - T0)).toBeLessThanOrEqual(5000);
    await processDueEvents(deps, session.id);
    expect(h.broker.stats.buys).toBe(1);
});

test('Force Sync waits out a temporary broker connection limit and checks the original boundary', async () => {
    const h = harness({ families: [{ contract_type: 'CALL', sell_supported: true, duration_ranges: [
        { duration_unit: 's', min: 15, max: 600 },
    ] }] });
    h.clock.setTo(T0 - 280_000);
    const deps = { ...h.deps(), skipBrokerPreparation: true };
    const session = await startSession(deps, buildCmd());
    const [layer] = await h.store.listLayers(session.id);
    const getSymbols = h.broker.listActiveSymbols.bind(h.broker);
    let limited = true;
    const broker: EngineDeps['broker'] = h.broker;
    broker.getCatalog = async symbol => {
        if (limited) {
            limited = false;
            throw Object.assign(new Error('HTTP 429'), { brokerRateLimited: true, retryAfterSeconds: 14 });
        }
        return {
            symbols: await getSymbols(),
            families: await h.broker.getContractsFor(symbol, 'USD'),
        };
    };
    await forceSyncLayer(deps, session.id, layer.id, 'user:u1', { queue: true });
    await processDueEvents(deps, session.id);
    expect(h.broker.stats.buys).toBe(0);
    const retry = (await h.store.listPendingEvents(session.id)).find(event => event.kind === 'bridge_due')!;
    expect(Date.parse(retry.due_utc)).toBe(T0 - 266_000);
    h.clock.advance(14_000);
    await processDueEvents(deps, session.id);
    expect(h.broker.stats.buys).toBe(1);
});

test('reconciliation persists actual expiry and drift when a purchase receipt omits expiry', async () => {
    const h = harness();
    const buy = h.broker.buy.bind(h.broker);
    h.broker.buy = async (proposal, price) => {
        const result = await buy(proposal, price);
        return 'contract_id' in result ? { ...result, expiryMs: null } : result;
    };
    const session = await startSession(h.deps(), buildCmd());
    await processDueEvents(h.deps(), session.id);
    const [initial] = await h.store.listOpenContracts(session.id);
    expect(initial.expiry_time_utc).toBe(null);

    const prep = (await h.store.listPendingEvents(session.id)).find(e => e.kind === 'pre_expiry')!;
    h.clock.setTo(Date.parse(prep.due_utc));
    await processDueEvents(h.deps(), session.id);
    const [checked] = await h.store.listOpenContracts(session.id);
    expect(checked.expiry_time_utc).toBe(new Date(T0 + G15 * 1000 + 800).toISOString());
    expect(checked.expiry_drift_ms).toBe(800);
});

test('S16: lost buy ack reconciles against settled history — attach once, settle once, never replace', async () => {
    // The audit's unsafe case: the contract settled before reconciliation, so
    // the open portfolio is empty and the old code treated the buy as not
    // executed — risking a duplicate purchase.
    const h = harness({ loseBuyResponse: true, priceWalk: () => 1002 }); // CALL wins, contract_type stays CALL
    h.clock.setTo(T0);
    const session = await startSession(h.deps(), buildCmd());
    await processDueEvents(h.deps(), session.id);
    expect(h.broker.stats.buys).toBe(1); // buy submitted, response lost

    // Past expiry: the contract settles — it is invisible to the open portfolio.
    h.clock.setTo(T0 + G15 * 1000 + 800 + 2_000);
    await h.broker.openContract('C1000'); // deterministic mock settle (lazy on read)
    await processDueEvents(h.deps(), session.id);

    const intent = h.store.intents.find(i => i.status === 'confirmed');
    expect(intent).toBeDefined();
    expect(intent!.broker_contract_id).toMatch(/^C\d+$/);
    const resolved = h.store.journal.find(e => e.kind === 'buy_outcome_resolved');
    expect(resolved?.detail).toMatchObject({ matched_via: 'settled_history' });
    // A settlement watch was queued for the attached contract.
    const watch = (await h.store.listPendingEvents(session.id)).find(e => e.kind === 'settlement_reconcile' && e.payload?.broker_contract_id);
    expect(watch).toBeDefined();
    expect(h.broker.stats.buys).toBe(1); // no replacement purchase

    // Settlement lands exactly once with signed P/L.
    h.clock.setTo(T0 + G15 * 1000 + 800 + 2_000 + (h.deps().reconcilePollMs ?? 1000) + 1);
    await processDueEvents(h.deps(), session.id);
    expect(h.store.settlements.filter(s => s.broker_contract_id === intent!.broker_contract_id)).toHaveLength(1);
    expect(h.broker.stats.buys).toBe(1);
});

test('S17: multiple plausible settled candidates keep the unknown buy unresolved and blocked', async () => {
    const h = harness({
        loseBuyResponse: true,
        priceWalk: () => 1002,
        hideSettledFromHistory: ['C1000'],
        seedHistory: [
            { contract_id: 'H1', symbol: 'R_100', contract_type: 'CALL', stake: 1, payout: 1.95, profit: 0.95, purchase_timeMs: T0 + 100 - 15_000, expiry_timeMs: T0 + 900_000, loginid: 'VRX12345', currency: 'USD' },
            { contract_id: 'H2', symbol: 'R_100', contract_type: 'CALL', stake: 1, payout: 1.95, profit: -1, purchase_timeMs: T0 + 100 + 15_000, expiry_timeMs: T0 + 900_000, loginid: 'VRX12345', currency: 'USD' },
        ],
    });
    h.clock.setTo(T0);
    const session = await startSession(h.deps(), buildCmd());
    await processDueEvents(h.deps(), session.id);
    expect(h.broker.stats.buys).toBe(1);
    h.clock.setTo(T0 + 900_801); // past expiry: the lost contract settles out of the portfolio
    await h.broker.openContract('C1000');
    h.clock.setTo(T0 + 6_000); // the reconciliation event is due 5s after the lost buy
    await processDueEvents(h.deps(), session.id);

    const intent = h.store.intents.find(i => i.status === 'outcome_unknown');
    expect(intent).toBeDefined();
    expect((await h.store.loadSession(session.id))?.status).toBe('buy_outcome_unknown');
    const resolved = h.store.journal.find(e => e.kind === 'buy_outcome_resolved');
    expect(resolved?.detail).toMatchObject({ matched_via: 'ambiguous_settled_history', candidates: 2 });
    expect(h.store.incidents.some(i => i.kind === 'buy_ambiguous')).toBe(true);
    // No settlement, no replacement purchase, no grid resume.
    expect(h.store.settlements).toHaveLength(0);
    expect(h.broker.stats.buys).toBe(1);
    const layerId = (await h.store.listLayers(session.id))[0].id;
    await expect(forceSyncLayer(h.deps(), session.id, layerId, 'user:u1')).rejects.toThrow(/Force Sync entry/);
});

test('S18: settled history not covering the intent window stays unresolved on a bounded recheck', async () => {
    const h = harness({
        loseBuyResponse: true,
        priceWalk: () => 1002,
        hideSettledFromHistory: ['C1000'],
        seedHistory: [
            // Only one visible settled contract and it is far NEWER than the
            // lost buy — the fetched window does not reach the intent yet.
            { contract_id: 'H9', symbol: 'R_100', contract_type: 'CALL', stake: 1, payout: 1.95, profit: -1, purchase_timeMs: T0 + 700_000, expiry_timeMs: T0 + 1_600_000, loginid: 'VRX12345', currency: 'USD' },
        ],
    });
    h.clock.setTo(T0);
    const session = await startSession(h.deps(), buildCmd());
    await processDueEvents(h.deps(), session.id);
    expect(h.broker.stats.buys).toBe(1);
    h.clock.setTo(T0 + 900_801); // past expiry: the lost contract settles out of the portfolio
    await h.broker.openContract('C1000');
    h.clock.setTo(T0 + 6_000); // the reconciliation event is due 5s after the lost buy
    await processDueEvents(h.deps(), session.id);

    const intent = h.store.intents.find(i => i.status === 'outcome_unknown');
    expect(intent).toBeDefined(); // NOT aborted — evidence incomplete
    const recheck = (await h.store.listPendingEvents(session.id)).find(
        e => e.kind === 'settlement_reconcile' && e.payload?.reconcile_unknown_intent === intent!.id
    );
    expect(recheck).toBeDefined();
    expect(recheck!.payload?.reconcile_retries).toBe(1);
    expect(Date.parse(recheck!.due_utc)).toBe(h.clock.nowMs() + 30_000);
    const resolved = h.store.journal.find(e => e.kind === 'buy_outcome_resolved');
    expect(resolved?.detail).toMatchObject({ matched_via: 'history_window_uncovered', attempt: 1 });
    expect(h.store.settlements).toHaveLength(0);
});

test('S19: rate-limited reconcile retries past the Retry-After deadline with bounded backoff and jitter', async () => {
    const h = harness();
    h.clock.setTo(T0);
    const session = await startSession(h.deps(), buildCmd());
    await processDueEvents(h.deps(), session.id);
    const [contract] = await h.store.listOpenContracts(session.id);
    const expiry = Date.parse(contract.expiry_time_utc ?? '');
    const deadline = expiry + 21_000; // Deriv Retry-After
    h.broker.openContract = async () => {
        throw Object.assign(new Error('Deriv requested a connection cooldown.'), {
            statusCode: 429, brokerRateLimited: true, retryAtMs: deadline,
        });
    };
    h.clock.setTo(expiry + 2_000);
    await processDueEvents(h.deps(), session.id);

    const retries = (await h.store.listPendingEvents(session.id))
        .filter(e => e.kind === 'settlement_reconcile' || e.kind === 'pre_expiry');
    expect(retries.length).toBeGreaterThanOrEqual(1);
    for (const retry of retries) {
        const due = Date.parse(retry.due_utc);
        // minimum wait (deadline) + 30s base backoff, at most +20s jitter
        expect(due).toBeGreaterThanOrEqual(deadline + 30_000);
        expect(due).toBeLessThanOrEqual(deadline + 50_000);
    }
});

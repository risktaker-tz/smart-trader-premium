/**
 * Focused regressions — the layer as the authoritative settings owner (§3/§4)
 * and the per-contract Stop addendum.
 *
 * 1. Grid vs term: a layer configured for 5 minutes must buy 5-minute
 *    contracts while the session grid stays 15 minutes — and a legacy layer
 *    without a snapshot keeps inheriting the session term.
 * 2. Money management: each layer advances its own method and progression,
 *    duplicate settlement callbacks advance it exactly once, and individual
 *    max-trades / stop-loss pause that layer only.
 * 3. Stop races: a prepared/queued buy is cancelled by Stop; a buy that lost
 *    its response before Stop reconciles exactly once with replacement
 *    purchases blocked; an explicit Resume re-enables the layer; an edit
 *    never clears a Stop.
 */
import { FakeClock } from '../clock';
import { MockBroker } from '../broker';
import { InMemoryRangeStore } from '../test-support/in-memory-store';
import type { ProposalRequest } from '../broker';
import {
    EngineDeps,
    addLayer,
    editLayerSettings,
    processDueEvents,
    resumeLayer,
    startSession,
    StartCommand,
    stopLayer,
    layerPolicyStrategy,
} from '../engine';

const HOUR = 3600_000;
const G15 = 900;
const T0 = 10 * HOUR; // 10:00 UTC — a 15M boundary

const buildCmd = (overrides: Partial<StartCommand> = {}): StartCommand => ({
    session_id: undefined,
    name: 'Layer ownership regression',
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

/** Capture every proposal's requested duration per layer via a spy. */
const captureProposals = (broker: MockBroker) => {
    const captured: Array<{ duration: number; unit: string; amount: number }> = [];
    const original = broker.propose.bind(broker);
    jest.spyOn(broker, 'propose').mockImplementation(async (req: ProposalRequest) => {
        const request = req as { duration: number; duration_unit: string; amount: number };
        captured.push({ duration: request.duration, unit: request.duration_unit, amount: request.amount });
        return original(req);
    });
    return captured;
};

const B5_SETTINGS = {
    duration_value: 5,
    duration_unit: 'm' as const,
    base_stake: 2,
    money_management: { system: 'add' as const, parameter: 1 },
    max_trades: 0,
    stop_loss: null,
    take_profit: null,
    settings_revision: 1,
};

describe('grid vs term — the layer owns its duration (§3.3)', () => {
    test('B configured for 5 minutes buys 5-minute contracts on the shared 15-minute grid; A keeps 15', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
            settings: B5_SETTINGS,
        }, 'user:u1');
        expect(layerB.boundary_seconds).toBe(G15);       // grid stays the session grid
        expect(layerB.config.settings?.duration_value).toBe(5);

        const captured = captureProposals(h.broker);
        await processDueEvents(h.deps());          // first boundary is T0 — both entries due

        const byLayer = new Map(captured.map(c => [c.amount, c])); // A base 1, B base 2
        expect(byLayer.get(1)?.duration).toBe(15);  // A — session term
        expect(byLayer.get(2)?.duration).toBe(5);   // B — its own term
        expect(captured.length).toBe(2);
    });

    test('the term survives settlement: B continuation proposes 5 minutes again', async () => {
        // Grid = 5 minutes so B's 5-minute contract settles exactly ON the
        // grid: its continuation is a plain ordinary entry (no bridge), which
        // isolates the term-preservation assertion.
        const h = harness({ priceWalk: () => 900 }); // every CALL loses — the chain continues
        const session = await startSession(h.deps(), buildCmd({
            strategy: { ...buildCmd().strategy, grid_seconds: 300 },
        }));
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
            settings: B5_SETTINGS,
        }, 'user:u1');
        void layerB;
        const captured = captureProposals(h.broker);
        await processDueEvents(h.deps());          // boundary T0: A buys 15m, B buys 5m
        h.clock.advance(305_000);                  // past B's expiry (on the 5m grid)
        await processDueEvents(h.deps());          // B settles → ordinary continuation scheduled
        await processDueEvents(h.deps());          // settle chain
        h.clock.advance(295_000);                  // to the next 5m boundary
        await processDueEvents(h.deps());          // B's continuation enters
        expect(captured.length).toBeGreaterThanOrEqual(3);
        expect(captured[0].duration === 15 && captured[1].duration === 5).toBe(true);
        // B keeps its own 5-minute term after settlement.
        expect(captured.filter(c => c.duration === 5).length).toBeGreaterThanOrEqual(2);
        expect(captured.filter(c => c.duration === 15).length).toBeGreaterThanOrEqual(1);
    });

    test('a legacy layer without a snapshot keeps inheriting the session term', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
        }, 'user:u1'); // no settings — mixed-version rollout
        const captured = captureProposals(h.broker);
        await processDueEvents(h.deps());          // first boundary is T0
        expect(captured.length).toBe(2);
        expect(captured.every(c => c.duration === 15)).toBe(true);
    });

    test('layerPolicyStrategy: snapshot governs policy, session caps stay session-scoped', () => {
        const h = harness();
        void h;
        const session = { strategy: { duration_value: 15, duration_unit: 'm', base_stake: 1, max_stake: 10, max_layer_stake: 10, max_open_exposure: 20, max_daily_loss: 50, max_layers: 3 } } as never;
        const layer = { config: { settings: { duration_value: 5, duration_unit: 'm', base_stake: 2, max_stake: 999 } } } as never;
        const policy = layerPolicyStrategy(session, layer);
        expect(policy.duration_value).toBe(5);
        expect(policy.base_stake).toBe(2);
        expect(policy.max_stake).toBe(10);        // caps never leak in from a layer snapshot
    });
});

describe('per-layer money management and limits (§4)', () => {
    test('duplicate settlement callbacks advance the layer progression exactly once', async () => {
        const h = harness({ priceWalk: () => 900 }); // CALL always loses
        await startSession(h.deps(), buildCmd({
            strategy: { ...buildCmd().strategy, base_stake: 2, money_management: { system: 'add', parameter: 1 } },
        }));
        const captured = captureProposals(h.broker);
        await processDueEvents(h.deps());          // first buy at base 2 (boundary T0)
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());          // settle → advance add-fixed
        await processDueEvents(h.deps());
        h.clock.advance(G15 * 1000);
        await processDueEvents(h.deps());          // next boundary: buy at advanced stake
        const stakeAfterLoss = captured[captured.length - 1].amount;
        expect(stakeAfterLoss).toBe(3);            // base 2 + parameter 1 — add-fixed advanced
        // Each contract records exactly one terminal effect; the delayed
        // reconcile path cannot duplicate a settlement row.
        expect(new Set(h.store.settlements.map(x => x.broker_contract_id)).size)
            .toBe(h.store.settlements.length);
    });

    test('B hits its individual max trades; A keeps buying', async () => {
        const h = harness({ priceWalk: () => 900 }); // every buy loses
        const session = await startSession(h.deps(), buildCmd({ strategy: { ...buildCmd().strategy, max_trades_per_session: 50 } }));
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
            settings: { ...B5_SETTINGS, max_trades: 2 },
        }, 'user:u1');
        await processDueEvents(h.deps());          // boundary T0 — A and B buy (B trade 1)
        // Drive cycles until B's individual cap fires (bounded).
        for (let i = 0; i < 16; i += 1) {
            h.clock.advance(G15 * 1000);
            await processDueEvents(h.deps());
            await processDueEvents(h.deps());
            if (h.store.intents.some(x => x.layer_id === layerB.id && (x.error ?? '').includes('LAYER_MAX_TRADES'))) break;
        }
        const bBought = h.store.intents.filter(i => i.layer_id === layerB.id && i.submitted_utc).length;
        expect(bBought).toBe(2);                   // the cap held exactly
        const bIntents = h.store.intents.filter(i => i.layer_id === layerB.id);
        expect(bIntents.some(i => (i.error ?? '').includes('LAYER_MAX_TRADES'))).toBe(true);
        const aBuys = h.store.intents.filter(i => i.layer_id !== layerB.id && i.submitted_utc).length;
        expect(aBuys).toBeGreaterThanOrEqual(3);   // A kept buying past B's cap
    });

    test('B hits its individual stop-loss; A continues', async () => {
        const h = harness({ priceWalk: () => 900 }); // every CALL loses
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
            settings: { ...B5_SETTINGS, base_stake: 2, stop_loss: 1 },
        }, 'user:u1');
        await processDueEvents(h.deps());          // both buy at boundary T0 — B loses its stake 2
        // Drive cycles until B's individual stop-loss fires (bounded).
        for (let i = 0; i < 16; i += 1) {
            h.clock.advance(G15 * 1000);
            await processDueEvents(h.deps());
            await processDueEvents(h.deps());
            if (h.store.intents.some(x => x.layer_id === layerB.id && (x.error ?? '').includes('LAYER_STOP_LOSS'))) break;
        }
        const bIntents = h.store.intents.filter(i => i.layer_id === layerB.id);
        expect(bIntents.some(i => (i.error ?? '').includes('LAYER_STOP_LOSS'))).toBe(true);
        const layerBFinal = (await h.store.listLayers(session.id)).find(l => l.id === layerB.id)!;
        expect(layerBFinal.cumulative_pl).toBeLessThanOrEqual(-1);
        const aIntentCount = h.store.intents.filter(i => i.layer_id !== layerB.id && i.submitted_utc).length;
        expect(aIntentCount).toBeGreaterThanOrEqual(2); // A kept buying
    });
});

describe('per-contract Stop — races, reconciliation, resume (Addendum)', () => {
    test('Stop cancels queued work: a stopped layer submits zero purchases at its boundary', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerB = await addLayer(h.deps(), session.id, {
            symbol: 'R_100', contract_type: 'CALL', direction: 'call', barrier: null, barrier_offset: null,
            settings: B5_SETTINGS,
        }, 'user:u1');
        const buysBefore = h.broker.stats.buys;
        const { openContract } = await stopLayer(h.deps(), session.id, layerB.id, 'user:u1');
        expect(openContract).toBeNull();
        await processDueEvents(h.deps());          // boundary T0 — B's queued entry was cancelled
        const bIntents = h.store.intents.filter(i => i.layer_id === layerB.id);
        expect(bIntents.length).toBe(0);           // queued entry cancelled, nothing bought
        expect(h.broker.stats.buys - buysBefore).toBe(1); // A only
        // The fence holds in the final submission path too — a stale prepared
        // proposal would abort on the post-proposal layer re-check.
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.filter(e => e.layer_id === layerB.id && e.kind === 'entry_due')).toHaveLength(0);
    });

    test('Stop after transmission (unknown outcome) reconciles exactly once and stays stopped', async () => {
        const h = harness({ loseBuyResponse: true, priceWalk: () => 1001 });
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await processDueEvents(h.deps());          // buy response lost → outcome_unknown
        expect(h.store.intents[0].status).toBe('outcome_unknown');
        const { openContract } = await stopLayer(h.deps(), session.id, layerA.id, 'user:u1');
        // The response was lost before a contract row existed — the attempt
        // is owned at intent level; its reconcile event survives the Stop.
        expect(openContract).toBeNull();
        expect(h.store.intents[0].status).toBe('outcome_unknown');
        const pendingAfterStop = await h.store.listPendingEvents(session.id);
        expect(pendingAfterStop.some(e => e.layer_id === layerA.id && e.kind === 'settlement_reconcile')).toBe(true);
        h.clock.advance(G15 * 1000 + 5000);
        await processDueEvents(h.deps());          // reconcile the unknown buy via portfolio
        await processDueEvents(h.deps());          // settled contract records its outcome
        expect(h.store.settlements.length).toBe(1); // recorded exactly once
        const resolved = h.store.intents[0];
        expect(resolved.status).toBe('confirmed');
        const layerAfter = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerAfter.suppress_auto_replace).toBe(true);   // replacement stays blocked
        // The fence is functional: no pending purchase work, zero new buys.
        const pendingForLayer = (await h.store.listPendingEvents(session.id))
            .filter(e => e.layer_id === layerA.id && ['entry_due', 'prepare_entry', 'bridge_due'].includes(e.kind));
        expect(pendingForLayer).toHaveLength(0);
        // The Stop and the settlement are both journaled, in order.
        const kinds = h.store.journal.filter(j => j.layer_id === layerA.id).map(j => j.kind);
        expect(kinds).toContain('layer_stopped');
        expect(kinds).toContain('settlement');
        const buysAfterStop = h.broker.stats.buys;
        h.clock.advance(G15 * 1000);
        await processDueEvents(h.deps());
        expect(h.broker.stats.buys).toBe(buysAfterStop);       // zero new purchases
    });

    test('an explicit Resume re-enables the stopped layer; an edit never clears the Stop', async () => {
        const h = harness();
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await stopLayer(h.deps(), session.id, layerA.id, 'user:u1');
        // An edit while stopped saves settings but must NOT clear the Stop.
        const saved = await editLayerSettings(h.deps(), session.id, layerA.id, 'user:u1', {
            duration_value: 5, duration_unit: 'm', base_stake: 1.5, max_trades: 4,
            stop_loss: null, take_profit: null,
        });
        expect(saved.settings_revision).toBe(1);
        const afterEdit = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(afterEdit.suppress_auto_replace).toBe(true);
        expect(afterEdit.config.settings?.base_stake).toBe(1.5);
        // Repeated Stop is safe; Resume is the only way back.
        await stopLayer(h.deps(), session.id, layerA.id, 'user:u1');
        await resumeLayer(h.deps(), session.id, layerA.id, 'user:u1');
        const afterResume = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(afterResume.suppress_auto_replace).toBe(false);
        expect(afterResume.status).toBe('waiting_boundary');
        const pending = await h.store.listPendingEvents(session.id);
        expect(pending.some(e => e.layer_id === layerA.id && e.kind === 'entry_due')).toBe(true);
        // The resumed layer runs under its edited settings (5-minute term).
        const captured = captureProposals(h.broker);
        await processDueEvents(h.deps());          // resume scheduled the next entry
        expect(captured[0]?.duration).toBe(5);
        expect(captured[0]?.amount).toBe(1.5);
    });

    test('selling a stopped layer’s open contract still works and records one outcome', async () => {
        const h = harness({ priceWalk: () => 1000 });
        const session = await startSession(h.deps(), buildCmd());
        const layerA = (await h.store.listLayers(session.id))[0];
        await processDueEvents(h.deps());          // A buys at boundary T0, contract open
        await stopLayer(h.deps(), session.id, layerA.id, 'user:u1');
        const open = await h.store.listOpenContracts(session.id);
        expect(open).toHaveLength(1);
        const { sellContracts } = await import('../engine');
        const results = await sellContracts(h.deps(), session.id, 'one', [open[0].id], 'user:u1');
        expect(results[0].state).toBe('sold');
        const layerAfter = (await h.store.listLayers(session.id)).find(l => l.id === layerA.id)!;
        expect(layerAfter.suppress_auto_replace).toBe(true);   // sold legs stay suppressed
        expect(h.store.settlements.length).toBe(1);            // one terminal effect
    });
});

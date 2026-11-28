// MASTER PRECISION AUDIT §1/§4/§6 — Bubble Lab's independent configuration
// store. These specs prove the guarantees the audit demands:
//   • seed-once: the Trading Lab catalog seeds the store exactly once; later
//     lab edits NEVER propagate (independence in BOTH directions).
//   • per-family switching: each contract family keeps its own values.
//   • frozen run configuration: the explicit trade configuration handed to
//     the execution engine is immutable — later edits cannot mutate it.
//   • owned-history scope: bubble-origin purchase ids are recorded
//     idempotently and bounded; Clear history drops settled scope but
//     preserves unsettled obligations.
//   • persistence: state survives reload with a defaults-merge so config
//     fields added by app updates can never be undefined.
import type { ContractTypeConfig } from '@/pages/digit-trading-lab/digit-trading-engine';
import { act } from '@testing-library/react';
import {
    BUBBLE_LAB_CONFIG_STORAGE_KEY,
    buildFrozenBubbleLabRun,
    clearBubbleLabHistoryScope,
    ensureBubbleLabFamilyConfig,
    getBubbleLabConfigState,
    isBubbleLabOwnedContract,
    patchBubbleLabConfig,
    recordBubbleLabContract,
    resetBubbleLabConfigForTests,
    seedBubbleLabCatalog,
    setBubbleLabBarrierDigit,
    setBubbleLabContract,
    setBubbleLabSymbol,
    subscribeBubbleLabConfig,
} from '../bubble-lab-config';

const labCatalog: Record<string, Partial<ContractTypeConfig>> = {
    over_under: { baseStake: 1.5, purchaseDuration: 5, durationUnit: 't', prediction: 'over' },
    rise_fall: { baseStake: 2, purchaseDuration: 1, durationUnit: 't', prediction: 'rise' },
};

describe('Bubble Lab independent configuration store (MASTER PRECISION AUDIT §1)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        act(() => resetBubbleLabConfigForTests());
    });

    afterEach(() => {
        act(() => resetBubbleLabConfigForTests());
        window.localStorage.clear();
    });

    it('seeds ONCE from the lab catalog with the lab selection as the starting selection', () => {
        const firstSeed = seedBubbleLabCatalog(labCatalog, {
            contractType: 'over_under',
            symbol: 'R_100',
            barrierDigit: 5,
        });
        expect(firstSeed).toBe(true);
        const state = getBubbleLabConfigState();
        expect(state.seeded).toBe(true);
        expect(state.contractType).toBe('over_under');
        expect(state.symbol).toBe('R_100');
        expect(state.barrierDigit).toBe(5);
        expect(state.configs.over_under?.baseStake).toBe(1.5);

        // A second seed attempt (e.g. a lab publish after edits) is ignored.
        const secondSeed = seedBubbleLabCatalog(
            { over_under: { baseStake: 999, purchaseDuration: 9, durationUnit: 't', prediction: 'under' } },
            { contractType: 'rise_fall', symbol: '1HZ1V', barrierDigit: 2 }
        );
        expect(secondSeed).toBe(false);
        expect(getBubbleLabConfigState().configs.over_under?.baseStake).toBe(1.5);
        expect(getBubbleLabConfigState().contractType).toBe('over_under');
    });

    it('Bubble Lab edits never leak into the lab catalog material and lab edits never propagate', () => {
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
        patchBubbleLabConfig('over_under', { baseStake: 4.25, purchaseDuration: 3 });
        expect(getBubbleLabConfigState().configs.over_under?.baseStake).toBe(4.25);
        expect(getBubbleLabConfigState().configs.over_under!.purchaseDuration).toBe(3);
        // The original catalog object passed by the lab is NOT mutated.
        expect((labCatalog as Record<string, Record<string, unknown>>).over_under.baseStake).toBe(1.5);
    });

    it('per-family switching: each family keeps its OWN parameters', () => {
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
        patchBubbleLabConfig('over_under', { baseStake: 7 });
        act(() => setBubbleLabContract('rise_fall'));
        expect(getBubbleLabConfigState().contractType).toBe('rise_fall');
        // rise_fall keeps ITS seeded values, untouched by the over_under edit.
        expect(getBubbleLabConfigState().configs.rise_fall!.baseStake).toBe(2);
        expect(getBubbleLabConfigState().configs.over_under?.baseStake).toBe(7);
    });

    it('market and barrier selections are independent of the lab', () => {
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
        act(() => setBubbleLabSymbol('1HZ15V'));
        act(() => setBubbleLabBarrierDigit(8));
        const state = getBubbleLabConfigState();
        expect(state.symbol).toBe('1HZ15V');
        expect(state.barrierDigit).toBe(8);
        // Out-of-range barriers clamp into the digit domain.
        act(() => setBubbleLabBarrierDigit(42));
        expect(getBubbleLabConfigState().barrierDigit).toBe(9);
        act(() => setBubbleLabBarrierDigit(-3));
        expect(getBubbleLabConfigState().barrierDigit).toBe(0);
    });

    it('the frozen run configuration is EXPLICIT and IMMUTABLE (§1.7)', () => {
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
        const frozen = buildFrozenBubbleLabRun('over_under');
        expect(frozen).not.toBeNull();
        expect(frozen?.symbol).toBe('R_100');
        expect(frozen?.barrier).toBe(5);
        expect(frozen?.config.baseStake).toBe(1.5);
        expect(Object.isFrozen(frozen)).toBe(true);
        expect(Object.isFrozen(frozen?.config)).toBe(true);

        // Later edits (either surface) can NEVER mutate the run snapshot.
        patchBubbleLabConfig('over_under', { baseStake: 55, purchaseDuration: 9 });
        act(() => setBubbleLabSymbol('1HZ10V'));
        expect(frozen?.config.baseStake).toBe(1.5);
        expect(frozen?.config.purchaseDuration).toBe(5);
        expect(frozen?.symbol).toBe('R_100');

        // Unknown family → no fabricated configuration.
        expect(buildFrozenBubbleLabRun('nonexistent_family' as never)).toBeNull();
    });

    it('unknown families introduced later are seeded on first encounter; known families never overwritten', () => {
        seedBubbleLabCatalog({ over_under: { baseStake: 1.5 } }, { contractType: 'over_under' });
        patchBubbleLabConfig('over_under', { baseStake: 9 });
        ensureBubbleLabFamilyConfig('over_under', { baseStake: 123 });
        expect(getBubbleLabConfigState().configs.over_under?.baseStake).toBe(9); // untouched
        ensureBubbleLabFamilyConfig('new_family' as never, { baseStake: 3.5 });
        expect((getBubbleLabConfigState().configs as Record<string, { baseStake: number }>).new_family.baseStake).toBe(
            3.5
        );
    });

    it('state persists across reloads and merges stored families over the shared defaults', async () => {
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
        patchBubbleLabConfig('over_under', { baseStake: 6.5 });
        recordBubbleLabContract('777');
        const persisted = JSON.parse(window.localStorage.getItem(BUBBLE_LAB_CONFIG_STORAGE_KEY) || '{}');
        expect(persisted.seeded).toBe(true);
        expect(persisted.ownedContractIds).toEqual(['777']);

        // Simulate a reload: a fresh module instance rehydrates from
        // localStorage (the SAME load path the app boot applies).
        jest.resetModules();
        const reloaded = await import('../bubble-lab-config');
        const state = reloaded.getBubbleLabConfigState();
        expect(state.seeded).toBe(true);
        expect(state.contractType).toBe('over_under');
        expect(state.configs.over_under?.baseStake).toBe(6.5);
        // A stored family without a field receives the shared default.
        expect(state.configs.over_under?.takeProfit).toBeDefined();
        expect(reloaded.isBubbleLabOwnedContract('777')).toBe(true);
    });
});

describe('owned-history scope (§4) and Clear history (§6)', () => {
    beforeEach(() => {
        window.localStorage.clear();
        act(() => resetBubbleLabConfigForTests());
        seedBubbleLabCatalog(labCatalog, { contractType: 'over_under', symbol: 'R_100', barrierDigit: 5 });
    });

    afterEach(() => {
        act(() => resetBubbleLabConfigForTests());
        window.localStorage.clear();
    });

    it('purchase ids record idempotently, stay bounded, and drive the scope check', () => {
        recordBubbleLabContract('a');
        recordBubbleLabContract('a'); // duplicate — ignored
        recordBubbleLabContract('b');
        expect(getBubbleLabConfigState().ownedContractIds).toEqual(['a', 'b']);
        expect(isBubbleLabOwnedContract('a')).toBe(true);
        expect(isBubbleLabOwnedContract('zzz')).toBe(false);
        expect(isBubbleLabOwnedContract(undefined)).toBe(false);
        expect(isBubbleLabOwnedContract('')).toBe(false);
        for (let i = 0; i < 600; i++) recordBubbleLabContract(`id-${i}`);
        const ids = getBubbleLabConfigState().ownedContractIds;
        expect(ids.length).toBeLessThanOrEqual(500);
        expect(ids[ids.length - 1]).toBe('id-599'); // most recent retained
    });

    it('Clear drops the settled history scope but PRESERVES the unsettled obligations (§6.4)', () => {
        recordBubbleLabContract('open-1');
        recordBubbleLabContract('settled-1');
        clearBubbleLabHistoryScope(['open-1']);
        expect(getBubbleLabConfigState().ownedContractIds).toEqual(['open-1']);
        expect(isBubbleLabOwnedContract('settled-1')).toBe(false);
        // Configuration is untouched by the clear.
        expect(getBubbleLabConfigState().configs.over_under?.baseStake).toBe(1.5);
        expect(getBubbleLabConfigState().contractType).toBe('over_under');
        // A clear with nothing to keep empties the scope.
        clearBubbleLabHistoryScope([]);
        expect(getBubbleLabConfigState().ownedContractIds).toEqual([]);
    });

    it('subscribers are notified on every state change', () => {
        const changes: number[] = [];
        const unsubscribe = subscribeBubbleLabConfig(() => changes.push(changes.length + 1));
        recordBubbleLabContract('x');
        act(() => setBubbleLabSymbol('1HZ99V'));
        expect(changes.length).toBe(2);
        unsubscribe();
        recordBubbleLabContract('y');
        expect(changes.length).toBe(2); // no notification after unsubscribe
    });
});

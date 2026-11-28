/**
 * Tests for the Summary Card store's MULTI-CONTRACT registry — the Summary
 * drawer's ability to show EVERY active contract in multi-contract
 * scenarios (hedge legs, overlapping purchases) instead of only the most
 * recent one. The primary-card behavior (contract_info / movements /
 * clear semantics) is asserted alongside to prove it is unchanged.
 */
jest.mock('@/external/bot-skeleton', () => ({ api_base: {} }));
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/components/shared', () => ({
    getIndicativePrice: () => 0,
    isAccumulatorContract: (type?: string) => /ACCU/i.test(type ?? ''),
    isEqualObject: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b),
    isMultiplierContract: (type?: string) => /MULT/i.test(type ?? ''),
    Validator: class {},
}));
jest.mock('@/utils/multiplier', () => ({ getContractUpdateConfig: () => ({}) }));

import SummaryCardStore from '../summary-card-store';

const contract = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    contract_id: id,
    profit: 0,
    is_sold: 0,
    is_expired: 0,
    status: 'open',
    contract_type: 'CALL',
    currency: 'USD',
    ...overrides,
});

const createStore = () => new SummaryCardStore({} as never, { client: { loginid: 'CR90000000' } } as never);

describe('SummaryCardStore multi-contract registry', () => {
    it('keeps ONE entry per contract — updates in place, no duplicates', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        expect(store.contracts.map(entry => entry.id)).toEqual(['1', '2']);
        // A live update to leg 1 updates its entry in place.
        store.onBotContractEvent(contract('1', { profit: 3.3 }) as never);
        expect(store.contracts).toHaveLength(2);
        expect(store.contracts[0].profit).toBe(3.3);
    });

    it('exposes every OPEN contract as active, in purchase order', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        expect(store.active_contracts.map(entry => entry.id)).toEqual(['1', '2']);
    });

    it('other_active_contracts excludes the PRIMARY contract only', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        // The primary is the most recently reported contract.
        expect(store.contract_id).toBe('2');
        expect(store.other_active_contracts.map(entry => entry.id)).toEqual(['1']);
    });

    it('removes a leg when it settles — the other open legs stay listed', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        // Leg 1 settles (the settled emission keeps the existing format).
        store.onBotContractEvent(contract('1', { is_sold: 1, status: 'sold', profit: 5 }) as never);
        expect(store.active_contracts.map(entry => entry.id)).toEqual(['2']);
        // Leg 2 settles — no open contracts remain.
        store.onBotContractEvent(contract('2', { is_expired: 1, status: 'sold', profit: -2 }) as never);
        expect(store.active_contracts).toEqual([]);
        // The settled result stays visible on the primary card.
        expect(store.contract_info?.id).toBe('2');
    });

    it('a full clear (account switch / unrecoverable error) drops the registry', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        store.clear();
        expect(store.contracts).toEqual([]);
        expect(store.contract_info).toBeNull();
    });

    it('the per-purchase clear(false) keeps other open legs listed', () => {
        const store = createStore();
        store.onBotContractEvent(contract('1') as never);
        store.onBotContractEvent(contract('2') as never);
        // The primary-card path calls clear(false) on every NEW contract id.
        store.clear(false);
        expect(store.contracts.map(entry => entry.id)).toEqual(['1', '2']);
    });

    it('a hedge emits TWO active cards: primary + exactly one other', () => {
        const store = createStore();
        // The lab's hedge emits each leg once — the Summary renders the
        // primary card PLUS every other active contract card.
        store.onBotContractEvent(contract('leg-rise') as never);
        store.onBotContractEvent(contract('leg-fall') as never);
        expect(store.other_active_contracts).toHaveLength(1);
        expect(store.other_active_contracts[0].id).toBe('leg-rise');
    });
});

/** Rise/Fall Boom and Crash Indices — capability engine, duration rules, purchase gate and discovery.
 *  The `contracts_for` / `active_symbols` shapes below are the ones the
 *  provider returned on 2026-11-24 (V1 options public, anonymous). They are
 *  FIXTURES, not a whitelist: production always derives from live answers. */
import {
    BOOM_CRASH_MIN_REFRESH_INTERVAL_MS,
    buildBoomCrashMarket,
    createBoomCrashDiscovery,
    EMPTY_BOOM_CRASH_DISCOVERY,
    evaluateBoomCrashTradeGate,
    formatBoomCrashDuration,
    getBoomCrashRangesForConfig,
    getBoomCrashUnitRanges,
    getDefaultBoomCrashDuration,
    intersectBoomCrashUnitRanges,
    isBoomCrashCandidateSymbol,
    reconcileBoomCrashDuration,
    validateBoomCrashDuration,
    type BoomCrashDiscoverySnapshot,
    type BoomCrashUnit,
    type BoomCrashMarket,
} from '../rise-fall-boom-crash-engine';
import { TRADING_LAB_CONTRACT_TYPE_OPTIONS } from '../matches-tool-engine';
import { CARD_REGISTRY } from '../card-reorder';
import type { ContractTypeConfig } from '../digit-trading-engine';

const entry = (contract_type: string, expiry_type: string, min: string, max: string, category = 'callput') => ({
    contract_type,
    expiry_type,
    min_contract_duration: min,
    max_contract_duration: max,
    contract_category: category,
    sentiment: 'up',
});
const contractsFor = (available: unknown[]) => ({ contracts_for: { available } });
const symbol = (code: string, display_name: string, extra: Record<string, unknown> = {}) => ({
    symbol: code,
    display_name,
    market: 'synthetic_index',
    submarket: 'crash_index',
    exchange_is_open: 1,
    is_trading_suspended: 0,
    ...extra,
});

const BOOM100 = symbol('BOOM100', 'Boom 100 Index');
const CRASH600 = symbol('CRASH600', 'Crash 600 Index');
const BOOM500 = symbol('BOOM500', 'Boom 500 Index');
const BOOM100_RESPONSE = contractsFor([
    entry('CALL', 'intraday', '15s', '1d'),
    entry('PUT', 'intraday', '15s', '1d'),
]);
const CRASH600_RESPONSE = contractsFor([
    entry('CALL', 'intraday', '2m', '1d'),
    entry('PUT', 'intraday', '2m', '1d'),
    entry('ACCU', 'tick', '1t', '10t', 'accumulators'),
    entry('MULTUP', 'intraday', '5t', '1d', 'multipliers'),
]);
const BOOM500_RESPONSE = contractsFor([entry('ACCU', 'tick', '1t', '10t', 'accumulators'), entry('MULTDOWN', 'tick', '1t', '10t', 'multipliers')]);
const VOLATILITY_RESPONSE = contractsFor([
    entry('CALL', 'daily', '1d', '365d'),
    entry('PUT', 'daily', '1d', '365d'),
    entry('CALL', 'intraday', '15s', '1d'),
    entry('PUT', 'intraday', '15s', '1d'),
    entry('CALL', 'tick', '1t', '10t'),
    entry('PUT', 'tick', '1t', '10t'),
]);

const at = (now: number) => (response: unknown, meta = BOOM100) => buildBoomCrashMarket(meta, response, now)!;
type TestConfig = Pick<
    ContractTypeConfig,
    'prediction' | 'riseFallHedging' | 'purchaseDuration' | 'durationUnit' | 'boomCrashDurationMarketSymbol'
>;
const config = (patch: Record<string, unknown> = {}): TestConfig =>
    ({
        prediction: 'rise',
        riseFallHedging: false,
        purchaseDuration: 15,
        durationUnit: 's',
        boomCrashDurationMarketSymbol: 'BOOM100',
        ...patch,
    }) as unknown as TestConfig;
const ready = (markets: BoomCrashMarket[], age = 0): BoomCrashDiscoverySnapshot => ({
    ...EMPTY_BOOM_CRASH_DISCOVERY,
    status: markets.length ? 'ready' : 'empty',
    markets,
    fetchedAt: 1_000_000,
    completeAt: 1_000_000 - age,
});

describe('Rise/Fall Boom and Crash Indices — placement', () => {
    it('sits directly between Rise/Fall and the Rise and Fall Tool with the exact label', () => {
        const values = TRADING_LAB_CONTRACT_TYPE_OPTIONS.map(option => option.value);
        const index = values.indexOf('rise_fall_boom_crash');
        expect(index).toBe(values.indexOf('rise_fall') + 1);
        // rise_fall_tool was excluded by the approved pass; with the nine
        // wired families in main-app order, the approved neighbour after
        // Rise/Fall Boom & Crash is Only Ups/Downs.
        expect(values[index + 1]).toBe('only_ups_downs');
        expect(values[index + 2]).toBe('high_low_tick');
        expect(TRADING_LAB_CONTRACT_TYPE_OPTIONS[index].label).toBe('Rise/Fall Boom and Crash Indices');
    });

    it('has the Rise/Fall cards in the same order without the Step Index Hedging Automation card', () => {
        const own = CARD_REGISTRY.rise_fall_boom_crash;
        // Exactly the Rise/Fall cards, in the same order, minus the Step Index card.
        expect(own.defaults).toEqual(CARD_REGISTRY.rise_fall.defaults.filter(id => id !== 'step_hedging'));
        expect(
            Object.fromEntries(Object.entries(CARD_REGISTRY.rise_fall.titles).filter(([id]) => id !== 'step_hedging'))
        ).toEqual(own.titles);
        expect(own.defaults).not.toContain('step_hedging');
        // The original Rise/Fall interface is untouched.
        expect(CARD_REGISTRY.rise_fall.defaults).toContain('step_hedging');
    });
});

describe('Rise/Fall Boom and Crash Indices — eligibility from provider capability', () => {
    it('asks about the Boom/Crash family only (provider family fields or provider display name)', () => {
        expect(isBoomCrashCandidateSymbol(symbol('BOOM100', 'Boom 100 Index'))).toBe(true);
        expect(isBoomCrashCandidateSymbol(symbol('X1', 'Crash 600 Index', { submarket: 'boom_index' }))).toBe(true);
        expect(isBoomCrashCandidateSymbol(symbol('R_100', 'Volatility 100 Index', { submarket: 'random_index' }))).toBe(false);
        expect(isBoomCrashCandidateSymbol(symbol('stp_rngr', 'Step Index', { submarket: 'step_index' }))).toBe(false);
        expect(isBoomCrashCandidateSymbol(symbol('BOOM300N', 'Boom 300 Index'))).toBe(true);
    });

    it('lists a market only when Deriv offers standard Rise/Fall for it', () => {
        expect(at(1)(BOOM100_RESPONSE)).toMatchObject({ symbol: 'BOOM100', displayName: 'Boom 100 Index', rise: { contractType: 'CALL' }, fall: { contractType: 'PUT' } });
        // Accumulators / Multipliers only → not a Rise/Fall market.
        expect(at(1)(BOOM500_RESPONSE, BOOM500)).toBeNull();
        // A CALL that belongs to another product (vanilla) is not Rise/Fall.
        expect(at(1)(contractsFor([entry('CALL', 'intraday', '15s', '1d', 'vanilla')]))).toBeNull();
        // One direction only → offered for that direction only.
        expect(at(1)(contractsFor([entry('PUT', 'intraday', '30s', '1d')]))).toMatchObject({ rise: null, fall: { contractType: 'PUT' } });
        expect(at(1)({ error: { code: 'RateLimit' } })).toBeNull();
    });
});

describe('Rise/Fall Boom and Crash Indices — duration from provider regimes', () => {
    it('derives units and bounds per regime: Boom/Crash advertise intraday only', () => {
        const boom = at(1)(BOOM100_RESPONSE);
        expect(getBoomCrashUnitRanges(boom.rise)).toEqual({ s: [{ min: 15, max: 86400 }], m: [{ min: 1, max: 1440 }], h: [{ min: 1, max: 24 }] });
        expect(getBoomCrashUnitRanges(at(1)(CRASH600_RESPONSE, CRASH600).fall)).toEqual({
            s: [{ min: 120, max: 86400 }],
            m: [{ min: 2, max: 1440 }],
            h: [{ min: 1, max: 24 }],
        });
        // No ticks, no days on a market that advertises no such regime.
        expect(getBoomCrashUnitRanges(boom.rise).t).toBeUndefined();
        expect(getBoomCrashUnitRanges(boom.rise).d).toBeUndefined();
    });

    it('offers ticks and days when the provider advertises those regimes', () => {
        const ranges = getBoomCrashUnitRanges(at(1)(VOLATILITY_RESPONSE, symbol('R_100', 'Volatility 100 Index', { submarket: 'random_index' })).rise);
        expect(ranges.t).toEqual([{ min: 1, max: 10 }]);
        expect(ranges.d).toEqual([{ min: 1, max: 365 }]);
        expect(ranges.s).toEqual([{ min: 15, max: 86400 }]);
    });

    it('never turns a missing or unparseable bound into "unlimited"', () => {
        const broken = at(1)(contractsFor([entry('CALL', 'intraday', 'n/a', '1d'), entry('PUT', 'intraday', '15s', '')]));
        expect(getBoomCrashUnitRanges(broken.rise)).toEqual({});
        expect(getBoomCrashUnitRanges(broken.fall)).toEqual({});
        const unknownRegime = at(1)(contractsFor([entry('CALL', 'future_type', '1d', '7d'), entry('PUT', 'future_type', '1d', '7d')]));
        expect(getBoomCrashUnitRanges(unknownRegime.rise)).toEqual({});
    });

    it('keeps several regimes apart (no assumption of one continuous range)', () => {
        const split = at(1)(
            contractsFor([entry('CALL', 'intraday', '15s', '1m'), entry('CALL', 'intraday', '10m', '1h'), entry('PUT', 'intraday', '15s', '1m'), entry('PUT', 'intraday', '10m', '1h')])
        );
        expect(getBoomCrashUnitRanges(split.rise).m).toEqual([{ min: 1, max: 1 }, { min: 10, max: 60 }]);
        expect(validate(split, 5, 'm').ok).toBe(false);
        expect(validate(split, 30, 'm').ok).toBe(true);
    });

    const validate = (market: BoomCrashMarket, duration: number, unit: string) => {
        const ranges = getBoomCrashRangesForConfig(market, config());
        return { ranges, ...validateBoomCrashDuration(ranges!, duration, unit as BoomCrashUnit) };
    };

    it('accepts every provider-bound value up to the maximum (no 15-second cap) and rejects the rest', () => {
        const boom = at(1)(BOOM100_RESPONSE);
        expect(validate(boom, 15, 's').ok).toBe(true);
        expect(validate(boom, 16, 's').ok).toBe(true);
        expect(validate(boom, 86400, 's').ok).toBe(true);
        expect(validate(boom, 1440, 'm').ok).toBe(true);
        expect(validate(boom, 24, 'h').ok).toBe(true);
        expect(validate(boom, 14, 's').ok).toBe(false);
        expect(validate(boom, 86401, 's').ok).toBe(false);
        expect(validate(boom, 1441, 'm').ok).toBe(false);
        expect(validate(boom, 25, 'h').ok).toBe(false);
        expect(validate(boom, 1.5, 's').ok).toBe(false);
        expect(validate(boom, 0, 's').ok).toBe(false);
        expect(validate(boom, 5, 't').ok).toBe(false);
        expect(validate(boom, 1, 'd').ok).toBe(false);
    });

    it('defaults to the market minimum in the unit the provider advertises it', () => {
        expect(getDefaultBoomCrashDuration(at(1)(BOOM100_RESPONSE).rise)).toEqual({ value: 15, unit: 's' });
        expect(getDefaultBoomCrashDuration(at(1)(CRASH600_RESPONSE, CRASH600).fall)).toEqual({ value: 2, unit: 'm' });
        expect(getDefaultBoomCrashDuration(at(1)(VOLATILITY_RESPONSE).rise)).toEqual({ value: 15, unit: 's' });
        expect(formatBoomCrashDuration(2, 'm')).toBe('2 minutes');
        expect(formatBoomCrashDuration(1, 'h')).toBe('1 hour');
    });

    it('intersects both legs for hedging', () => {
        const mixed = at(1)(contractsFor([entry('CALL', 'intraday', '15s', '1h'), entry('PUT', 'intraday', '2m', '1d')]));
        expect(intersectBoomCrashUnitRanges([getBoomCrashUnitRanges(mixed.rise), getBoomCrashUnitRanges(mixed.fall)]).m).toEqual([{ min: 2, max: 60 }]);
        expect(getBoomCrashRangesForConfig(mixed, config({ riseFallHedging: true }))!.s).toEqual([{ min: 120, max: 3600 }]);
    });
});

describe('Rise/Fall Boom and Crash Indices — duration reconciliation', () => {
    const boom = at(1)(BOOM100_RESPONSE);
    const crash = at(1)(CRASH600_RESPONSE, CRASH600);

    it('initialises to the market minimum on first selection', () => {
        const result = reconcileBoomCrashDuration(boom, config({ purchaseDuration: 1, durationUnit: 't', boomCrashDurationMarketSymbol: undefined }));
        expect(result).toEqual({ kind: 'update', patch: { purchaseDuration: 15, durationUnit: 's', boomCrashDurationMarketSymbol: 'BOOM100' }, notice: null });
    });

    it('keeps a valid user edit on the same market (ordinary refresh)', () => {
        expect(reconcileBoomCrashDuration(boom, config({ purchaseDuration: 3600 }))).toEqual({ kind: 'keep' });
        expect(reconcileBoomCrashDuration(boom, config({ purchaseDuration: 90, durationUnit: 'm' }))).toEqual({ kind: 'keep' });
    });

    it('re-initialises on market change with a notice', () => {
        const result = reconcileBoomCrashDuration(crash, config({ boomCrashDurationMarketSymbol: 'BOOM100' }));
        expect(result).toMatchObject({ kind: 'update', patch: { purchaseDuration: 2, durationUnit: 'm', boomCrashDurationMarketSymbol: 'CRASH600' } });
        expect((result as any).notice).toContain('Crash 600 Index');
    });

    it('keeps the selection on a direction change while valid, otherwise returns to the minimum with a notice', () => {
        const twoSided = at(1)(contractsFor([entry('CALL', 'intraday', '2m', '1d'), entry('PUT', 'intraday', '15s', '1d')]));
        expect(reconcileBoomCrashDuration(twoSided, config({ prediction: 'fall', purchaseDuration: 120, boomCrashDurationMarketSymbol: twoSided.symbol }))).toEqual({ kind: 'keep' });
        const narrowed = reconcileBoomCrashDuration(twoSided, config({ prediction: 'rise', purchaseDuration: 60, boomCrashDurationMarketSymbol: twoSided.symbol }));
        expect(narrowed).toMatchObject({ kind: 'update', patch: { purchaseDuration: 2, durationUnit: 'm' } });
        expect((narrowed as any).notice).toContain('no longer offered');
    });

    it('re-aligns when provider metadata stops allowing the saved duration', () => {
        const raised = at(1)(contractsFor([entry('CALL', 'intraday', '30s', '1d'), entry('PUT', 'intraday', '30s', '1d')]), { ...BOOM100 });
        const result = reconcileBoomCrashDuration(raised, config({ purchaseDuration: 15 }));
        expect(result).toMatchObject({ kind: 'update', patch: { purchaseDuration: 30, durationUnit: 's' } });
        expect((result as any).notice).toContain('Boom 100 Index');
    });

    it('reports hedging as unsupported when a direction is missing', () => {
        const oneSided = at(1)(contractsFor([entry('PUT', 'intraday', '30s', '1d')]));
        expect(reconcileBoomCrashDuration(oneSided, config({ riseFallHedging: true }))).toMatchObject({ kind: 'unsupported' });
    });

    it('takes the larger minimum when both hedge legs must be satisfied', () => {
        const mixed = at(1)(contractsFor([entry('CALL', 'intraday', '15s', '1d'), entry('PUT', 'intraday', '2m', '1d')]));
        expect(reconcileBoomCrashDuration(mixed, config({ riseFallHedging: true }))).toMatchObject({
            kind: 'update',
            patch: { purchaseDuration: 2, durationUnit: 'm' },
        });
    });
});

describe('Rise/Fall Boom and Crash Indices — purchase gate', () => {
    const boom = at(1_000_000)(BOOM100_RESPONSE);
    const now = 1_000_000;

    it('allows a verified market, direction and duration', () => {
        expect(evaluateBoomCrashTradeGate(ready([boom]), 'BOOM100', config(), now)).toEqual({ ok: true });
        expect(evaluateBoomCrashTradeGate(ready([boom]), 'BOOM100', config({ prediction: null, riseFallHedging: true }), now)).toEqual({ ok: true });
    });

    it('treats an absent market as ineligible only when the whole list is confirmed', () => {
        const fresh = evaluateBoomCrashTradeGate(ready([boom]), 'BOOM500', config(), now);
        expect(fresh).toMatchObject({ ok: false, fatal: true });
        const stale = evaluateBoomCrashTradeGate(ready([boom], 11 * 60 * 1000), 'BOOM500', config(), now);
        expect(stale).toMatchObject({ ok: false, fatal: false });
        expect(evaluateBoomCrashTradeGate(EMPTY_BOOM_CRASH_DISCOVERY, 'BOOM100', config(), now)).toMatchObject({ ok: false, fatal: false });
    });

    it('waits (never buys) while the market answer is stale', () => {
        const old = { ...boom, verifiedAt: now - 11 * 60 * 1000 };
        expect(evaluateBoomCrashTradeGate(ready([old]), 'BOOM100', config(), now)).toMatchObject({ ok: false, fatal: false });
    });

    it('stops on a suspended market, an unsupported direction and an unusable duration', () => {
        expect(evaluateBoomCrashTradeGate(ready([{ ...boom, isTradingSuspended: true }]), 'BOOM100', config(), now)).toMatchObject({ ok: false, fatal: true });
        const oneSided = at(now)(contractsFor([entry('PUT', 'intraday', '30s', '1d')]), symbol('CRASH500', 'Crash 500 Index'));
        expect(evaluateBoomCrashTradeGate(ready([oneSided]), 'CRASH500', config({ riseFallHedging: true }), now)).toMatchObject({ ok: false, fatal: true });
        expect(evaluateBoomCrashTradeGate(ready([oneSided]), 'CRASH500', config({ boomCrashDurationMarketSymbol: 'CRASH500' }), now)).toMatchObject({ ok: false, fatal: true });
        expect(evaluateBoomCrashTradeGate(ready([boom]), 'BOOM100', config({ prediction: null }), now)).toMatchObject({ ok: false, fatal: true });
    });

    it('waits while the duration is being set to the market minimum', () => {
        const verdict = evaluateBoomCrashTradeGate(ready([boom]), 'BOOM100', config({ boomCrashDurationMarketSymbol: 'CRASH600', purchaseDuration: 2, durationUnit: 'm' }), now);
        expect(verdict).toMatchObject({ ok: false, fatal: false });
    });
});

describe('Rise/Fall Boom and Crash Indices — discovery', () => {
    const makeRequest = (handler: (request: Record<string, unknown>) => unknown) => {
        const calls: Record<string, unknown>[] = [];
        return {
            calls,
            request: async (payload: Record<string, unknown>) => {
                calls.push(payload);
                return handler(payload);
            },
        };
    };
    const activeList = (...symbols: unknown[]) => ({ active_symbols: symbols });
    const list = [BOOM100, { ...CRASH600 }, { ...BOOM500 }];
    const answer = (contracts: Record<string, unknown>) => (request: Record<string, unknown>) =>
        request.active_symbols ? activeList(...list) : contracts[String(request.contracts_for)];

    it('derives the list from active_symbols + contracts_for and skips ineligible markets', async () => {
        const { request, calls } = makeRequest(answer({ BOOM100: BOOM100_RESPONSE, CRASH600: CRASH600_RESPONSE, BOOM500: BOOM500_RESPONSE }));
        const store = createBoomCrashDiscovery(request);
        const snapshot = await store.refresh({ accountKey: 'CR-1' });
        expect(snapshot.status).toBe('ready');
        expect(snapshot.markets.map(market => market.symbol)).toEqual(['BOOM100', 'CRASH600']);
        expect(snapshot.completeAt).not.toBeNull();
        expect(snapshot.error).toBeNull();
        expect(calls.filter(call => call.active_symbols).length).toBe(1);
        expect(calls.filter(call => call.contracts_for).length).toBe(3);
    });

    it('a transient failure never removes a market: the previous answer is kept with its ORIGINAL timestamp', async () => {
        let failCrash = false;
        const { request } = makeRequest((payload: Record<string, unknown>) => {
            if (payload.active_symbols) return activeList(...list);
            if (payload.contracts_for === 'CRASH600' && failCrash) return { error: { code: 'RateLimit', message: 'RateLimit' } };
            return answer({ BOOM100: BOOM100_RESPONSE, CRASH600: CRASH600_RESPONSE, BOOM500: BOOM500_RESPONSE })(payload);
        });
        const store = createBoomCrashDiscovery(request);
        const first = await store.refresh({ accountKey: 'CR-1' });
        const verifiedAt = first.markets.find(market => market.symbol === 'CRASH600')!.verifiedAt;
        failCrash = true;
        const second = await store.refresh({ accountKey: 'CR-1', force: true });
        expect(second.markets.map(market => market.symbol)).toEqual(['BOOM100', 'CRASH600']);
        expect(second.markets.find(market => market.symbol === 'CRASH600')!.verifiedAt).toBe(verifiedAt);
        expect(second.unverifiedSymbols).toEqual(['CRASH600']);
        expect(second.completeAt).toBe(first.completeAt);
        expect(second.error).toContain('could not be re-verified');
    });

    it('distinguishes confirmed-unavailable (removal) from unknown', async () => {
        let removed = false;
        const { request } = makeRequest((payload: Record<string, unknown>) => {
            if (payload.active_symbols) return activeList(...list);
            if (payload.contracts_for === 'BOOM100' && removed) return BOOM500_RESPONSE;
            return answer({ BOOM100: BOOM100_RESPONSE, CRASH600: CRASH600_RESPONSE, BOOM500: BOOM500_RESPONSE })(payload);
        });
        const store = createBoomCrashDiscovery(request);
        await store.refresh({ accountKey: 'CR-1' });
        removed = true;
        const after = await store.refresh({ accountKey: 'CR-1', force: true });
        expect(after.status).toBe('ready');
        expect(after.markets.map(market => market.symbol)).toEqual(['CRASH600']);
        // A complete, fresh refresh says the market is gone → confirmed ineligible.
        expect(evaluateBoomCrashTradeGate(after, 'BOOM100', config())).toMatchObject({ ok: false, fatal: true });
    });

    it('reports an error (not "no markets") when nothing can be verified', async () => {
        const { request } = makeRequest(() => ({ error: { code: 'RateLimit', message: 'RateLimit' } }));
        const store = createBoomCrashDiscovery(request);
        const snapshot = await store.refresh({ accountKey: 'CR-1' });
        expect(snapshot.status).toBe('error');
        expect(snapshot.error).toContain('could not be refreshed');
        expect(snapshot.completeAt).toBeNull();
    });

    it('re-verifies the known candidates when only the market list call fails', async () => {
        let listDown = false;
        const { request } = makeRequest((payload: Record<string, unknown>) => {
            if (payload.active_symbols) {
                if (listDown) throw new Error('socket closed');
                return activeList(...list);
            }
            return answer({ BOOM100: BOOM100_RESPONSE, BOOM500: BOOM500_RESPONSE })(payload);
        });
        const store = createBoomCrashDiscovery(request);
        await store.refresh({ accountKey: 'CR-1' });
        listDown = true;
        const after = await store.refresh({ accountKey: 'CR-1', force: true });
        expect(after.status).toBe('ready');
        expect(after.markets.map(market => market.symbol)).toEqual(['BOOM100']);
        expect(after.error).toContain('could not be refreshed');
    });

    it('de-duplicates repeated symbols and never floods the API (coalesced runs, minimum interval)', async () => {
        const { request, calls } = makeRequest((payload: Record<string, unknown>) => {
            if (payload.active_symbols) return activeList(BOOM100, { ...BOOM100 }, { ...BOOM500 });
            return BOOM500_RESPONSE;
        });
        const store = createBoomCrashDiscovery(request);
        const [first, second] = await Promise.all([store.refresh({ accountKey: 'CR-1' }), store.refresh({ accountKey: 'CR-1' })]);
        expect(second).toBe(first);
        expect(calls.filter(call => call.contracts_for).length).toBe(2);
        expect(first.status).toBe('empty');
        const before = calls.length;
        await store.refresh({ accountKey: 'CR-1' });
        expect(calls.length).toBe(before);
        expect(BOOM_CRASH_MIN_REFRESH_INTERVAL_MS).toBeGreaterThan(0);
        // An account switch always re-verifies.
        await store.refresh({ accountKey: 'CR-2' });
        expect(calls.length).toBe(before + 3);
    });
});

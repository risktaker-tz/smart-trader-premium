// Bubble Lab follow-up §5 C4 — market selector parity evidence.
//
// The Trading Lab MarketSelector and the Bubble Lab market selector now share
// ONE authoritative catalog builder (market-catalog.ts). These specs prove,
// over controlled fixtures derived from the authoritative active_symbols
// schema:
//  - identical identity sets, grouping, ordering and labels between the
//    shared builder's grouped output and the flattened Bubble Lab union;
//  - ZERO duplicates in the union (a market surfaced twice — e.g. through
//    multiple contract types — still appears exactly once);
//  - canonical identity is the provider symbol code, never a label;
//  - distinct symbols with similar display names both survive;
//  - all compatibility metadata (category path, availability status) is
//    preserved through deduplication;
//  - the REQUIRED_1S injection behaves exactly like the Trading Lab selector;
//  - keyword filtering matches the Trading Lab selector search behavior.
import {
    buildMarketCatalogGroups,
    ensureVolatilitySymbols,
    flattenMarketCatalog,
    REQUIRED_1S_SYMBOLS,
    TActiveSymbol,
} from '../market-catalog';

const symbol = (overrides: Record<string, unknown>): TActiveSymbol => ({
    symbol: 'UNKNOWN',
    underlying_symbol: 'UNKNOWN',
    display_name: 'Unknown',
    market: 'synthetic_index',
    market_display_name: 'Derived',
    submarket: 'random_index',
    submarket_display_name: 'Continuous Indices',
    exchange_is_open: true,
    is_trading_suspended: false,
    ...overrides,
});

const FX_FIXTURE: TActiveSymbol[] = [
    symbol({
        symbol: 'R_100',
        display_name: 'Volatility 100 Index',
        submarket: 'random_index',
        submarket_display_name: 'Continuous Indices',
    }),
    symbol({
        symbol: '1HZ15V',
        display_name: 'Volatility 15 (1s) Index',
    }),
    symbol({
        symbol: 'frxEURUSD',
        display_name: 'EUR/USD',
        market: 'forex',
        market_display_name: 'Forex',
        submarket: 'major',
        submarket_display_name: 'Major',
        exchange_is_open: true,
    }),
    symbol({
        symbol: 'frxGBPUSD',
        display_name: 'GBP/USD',
        market: 'forex',
        market_display_name: 'Forex',
        submarket: 'major',
        submarket_display_name: 'Major',
        exchange_is_open: false,
    }),
    symbol({
        symbol: 'frxAUDCAD',
        display_name: 'AUD/CAD',
        market: 'forex',
        market_display_name: 'Forex',
        submarket: 'minor',
        submarket_display_name: 'Minor',
        exchange_is_open: true,
    }),
];

// A market ordering that puts Derived first — proves the synthetic_index
// pinned-first order comes from getMarketsOrder, exactly like the drawer's
// selector.
const MARKETS_ORDER = ['synthetic_index', 'forex'];

describe('market-catalog (Trading Lab ⇄ Bubble Lab shared authoritative catalog)', () => {
    it('groups and orders exactly like the Trading Lab selector (synthetic first, provider order within)', () => {
        const groups = buildMarketCatalogGroups(FX_FIXTURE, MARKETS_ORDER);

        expect(groups.map(group => group.name)).toEqual(['Derived', 'Forex']);
        expect(groups[0].subgroups.map(subgroup => subgroup.name)).toEqual(['Continuous Indices']);
        expect(groups[0].subgroups[0].items.map(item => item.symbol.symbol)).toEqual(['R_100', '1HZ15V']);
        expect(groups[1].subgroups.map(subgroup => subgroup.name)).toEqual(['Major', 'Minor']);
        expect(groups[1].subgroups[0].items.map(item => item.symbol.symbol)).toEqual(['frxEURUSD', 'frxGBPUSD']);
    });

    it('flattenMarketCatalog produces the exact union of the grouped catalog — zero omissions, zero surprises', () => {
        const groups = buildMarketCatalogGroups(FX_FIXTURE, MARKETS_ORDER);
        const flat = flattenMarketCatalog(groups);

        const groupedIdentities = groups.flatMap(group =>
            group.subgroups.flatMap(subgroup => subgroup.items.map(item => item.symbol.symbol))
        );
        expect(flat.map(entry => entry.symbol)).toEqual(groupedIdentities);
        expect(new Set(flat.map(entry => entry.symbol)).size).toBe(flat.length);
        expect(flat.map(entry => entry.name)).toEqual([
            'Volatility 100 Index',
            'Volatility 15 (1s) Index',
            'EUR/USD',
            'GBP/USD',
            'AUD/CAD',
        ]);
    });

    it('a canonical market surfaced multiple times appears exactly once (union, not concatenation)', () => {
        // The same identity arriving through two "contract discovery" rows —
        // dedupe must keep ONE entry and keep its FIRST authoritative position.
        const duplicated = [...FX_FIXTURE, symbol({ symbol: 'R_100', display_name: 'Volatility 100 Index' })];
        const flat = flattenMarketCatalog(buildMarketCatalogGroups(duplicated, MARKETS_ORDER));

        const occurrences = flat.filter(entry => entry.symbol === 'R_100');
        expect(occurrences).toHaveLength(1);
        expect(flat.filter(entry => entry.symbol === 'frxEURUSD')).toHaveLength(1);
    });

    it('distinct symbols with similar display names are NOT falsely deduplicated', () => {
        const similar = [
            symbol({ symbol: 'R_25', display_name: 'Volatility 25 Index' }),
            symbol({ symbol: '1HZ25V', display_name: 'Volatility 25 (1s) Index' }),
        ];
        const flat = flattenMarketCatalog(buildMarketCatalogGroups(similar, ['synthetic_index']));
        expect(flat.map(entry => entry.symbol).sort()).toEqual(['1HZ25V', 'R_25']);
    });

    it('deduplication preserves compatibility metadata (category path + availability) of the authoritative record', () => {
        const closed = symbol({
            symbol: 'frxGBPUSD',
            display_name: 'GBP/USD',
            market: 'forex',
            market_display_name: 'Forex',
            submarket: 'major',
            submarket_display_name: 'Major',
            exchange_is_open: false,
        });
        const open = symbol({
            symbol: 'frxGBPUSD',
            display_name: 'GBP/USD',
            market: 'forex',
            market_display_name: 'Forex',
            submarket: 'major',
            submarket_display_name: 'Major',
            exchange_is_open: true,
        });
        const flat = flattenMarketCatalog(buildMarketCatalogGroups([closed, open], ['forex']));
        expect(flat).toHaveLength(1);
        expect(flat[0].groupLabel).toBe('Forex › Major');
        expect(flat[0].status).toBe('closed');
        expect(flat[0].statusLabel).toBeTruthy();
    });

    it('injects the REQUIRED_1S symbols exactly like the Trading Lab selector, without duplicating existing ones', () => {
        const without1s = FX_FIXTURE.filter(entry => entry.symbol !== '1HZ15V');
        const ensured = ensureVolatilitySymbols(without1s);
        const ensuredSymbols = ensured.map(entry => entry.symbol);
        REQUIRED_1S_SYMBOLS.forEach(required => expect(ensuredSymbols).toContain(required.symbol));
        expect(ensuredSymbols.filter(code => code === '1HZ15V')).toHaveLength(1);

        // A provider answer that already carries every REQUIRED_1S symbol is
        // returned as-is — no duplicates injected.
        const complete = [...FX_FIXTURE, REQUIRED_1S_SYMBOLS[1], REQUIRED_1S_SYMBOLS[2]];
        const alreadyComplete = ensureVolatilitySymbols(complete);
        REQUIRED_1S_SYMBOLS.forEach(required =>
            expect(alreadyComplete.filter(entry => entry.symbol === required.symbol)).toHaveLength(1)
        );
    });

    it('keyword filtering matches the Trading Lab selector search behavior', () => {
        const groups = buildMarketCatalogGroups(FX_FIXTURE, MARKETS_ORDER, 'volatility');
        const flat = flattenMarketCatalog(groups);
        expect(flat.map(entry => entry.symbol)).toEqual(['R_100', '1HZ15V']);
    });
});

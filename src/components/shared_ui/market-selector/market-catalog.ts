// Authoritative market catalog shared by the Trading Lab MarketSelector and
// the Bubble Lab market selector (Bubble Lab follow-up §5 "Single
// authoritative market catalog").
//
// The Trading Lab selector owns market discovery, grouping, display labels,
// ordering and availability presentation. This module extracts that EXACT
// logic into one reusable, pure catalog builder so every consumer (Trading
// Lab dropdown, Bubble Lab select) derives its list from the same source —
// no second catalog, no hardcoded fallback, no per-contract duplication.
// Deduplication is a union of canonical market identities (`symbol`), never
// a concatenation of per-contract lists (follow-up §5 C2).

import { localize } from '@deriv-com/translations';

export type TActiveSymbol = {
    symbol: string;
    underlying_symbol?: string;
    display_name: string;
    original_display_name?: string;
    market: string;
    market_display_name: string;
    submarket?: string;
    submarket_display_name?: string;
    exchange_is_open?: boolean;
    is_trading_suspended?: boolean;
};

export type TMarketStatus = 'open' | 'closed' | 'suspended';

export type TMarketCatalogItem = {
    symbol: TActiveSymbol;
    displayName: string;
    status: { label: string; status: TMarketStatus };
};

export type TMarketCatalogSubgroup = {
    name: string;
    items: TMarketCatalogItem[];
    firstIndex: number;
};

export type TMarketCatalogGroup = {
    name: string;
    order: number;
    subgroups: TMarketCatalogSubgroup[];
};

// Volatility (1s) indices are part of the Trading Lab's supported catalog and
// are force-injected when the provider answer omits them (existing Trading
// Lab behavior — kept verbatim so both selectors stay in parity).
export const REQUIRED_1S_SYMBOLS: TActiveSymbol[] = [
    {
        symbol: '1HZ15V',
        underlying_symbol: '1HZ15V',
        display_name: 'Volatility 15 (1s) Index',
        market: 'synthetic_index',
        market_display_name: 'Derived',
        submarket: 'random_index',
        submarket_display_name: 'Continuous Indices',
        exchange_is_open: true,
        is_trading_suspended: false,
    },
    {
        symbol: '1HZ30V',
        underlying_symbol: '1HZ30V',
        display_name: 'Volatility 30 (1s) Index',
        market: 'synthetic_index',
        market_display_name: 'Derived',
        submarket: 'random_index',
        submarket_display_name: 'Continuous Indices',
        exchange_is_open: true,
        is_trading_suspended: false,
    },
    {
        symbol: '1HZ90V',
        underlying_symbol: '1HZ90V',
        display_name: 'Volatility 90 (1s) Index',
        market: 'synthetic_index',
        market_display_name: 'Derived',
        submarket: 'random_index',
        submarket_display_name: 'Continuous Indices',
        exchange_is_open: true,
        is_trading_suspended: false,
    },
];

export const ensureVolatilitySymbols = (symbols: TActiveSymbol[]) => {
    if (!Array.isArray(symbols)) return [];

    const sanitizedSymbols = symbols.filter(symbol => symbol && symbol.symbol);
    const existingCodes = new Set(sanitizedSymbols.map(symbol => symbol.symbol || symbol.underlying_symbol));
    const missingSymbols = REQUIRED_1S_SYMBOLS.filter(symbol => !existingCodes.has(symbol.symbol));

    if (!missingSymbols.length) return sanitizedSymbols;

    const filteredSymbols = sanitizedSymbols.filter(
        symbol => !REQUIRED_1S_SYMBOLS.some(req => req.symbol === symbol.symbol)
    );
    return [...filteredSymbols, ...missingSymbols];
};

export const formatMarketDisplayName = (symbol: TActiveSymbol) => {
    const name = symbol.original_display_name || symbol.display_name || symbol.symbol;
    if (/^[0-9]{2}[a-z]_/.test(name)) {
        return name.substring(name.indexOf('_') + 1);
    }
    return name;
};

export const getMarketStatus = (symbol: TActiveSymbol) => {
    if (symbol.is_trading_suspended) {
        return { label: localize('Suspended'), status: 'suspended' as const };
    }
    if (symbol.exchange_is_open) {
        return { label: localize('Market open'), status: 'open' as const };
    }
    return { label: localize('Market closed'), status: 'closed' as const };
};

/**
 * The authoritative grouped catalog — EXACTLY the Trading Lab
 * MarketSelector's grouping: markets ordered by `marketsOrder`
 * (chart_store.getMarketsOrder — synthetic_index pinned first, then first
 * appearance), submarkets by first appearance, items in provider order.
 * `keyword` reproduces the selector's display-name search filter.
 */
export const buildMarketCatalogGroups = (
    activeSymbols: TActiveSymbol[],
    marketsOrder: string[] | undefined,
    keyword = ''
): TMarketCatalogGroup[] => {
    if (!activeSymbols.length) return [];

    const marketOrderMap = new Map<string, number>();
    marketsOrder?.forEach((market: string, index: number) => marketOrderMap.set(market, index));

    const groupsMap = new Map<
        string,
        {
            order: number;
            subgroups: Map<
                string,
                {
                    items: TMarketCatalogItem[];
                    firstIndex: number;
                }
            >;
        }
    >();

    activeSymbols.forEach((symbol, index) => {
        const marketName = symbol.market_display_name || symbol.market;
        const submarketName = symbol.submarket_display_name || symbol.submarket || localize('Other');
        const displayName = formatMarketDisplayName(symbol);
        const status = getMarketStatus(symbol);
        const marketOrder = marketOrderMap.has(symbol.market)
            ? (marketOrderMap.get(symbol.market) ?? 0)
            : (marketsOrder?.length ?? 0);

        const marketGroup = groupsMap.get(marketName) || {
            order: marketOrder,
            subgroups: new Map(),
        };

        const subgroup = marketGroup.subgroups.get(submarketName) || {
            items: [],
            firstIndex: index,
        };

        subgroup.items.push({ symbol, displayName, status });
        marketGroup.subgroups.set(submarketName, subgroup);
        groupsMap.set(marketName, marketGroup);
    });

    const normalizedKeyword = keyword.trim().toLowerCase();

    return Array.from(groupsMap.entries())
        .sort(([, a], [, b]) => a.order - b.order)
        .map(([marketName, data]) => {
            const subgroups = Array.from(data.subgroups.entries())
                .sort(([, a], [, b]) => a.firstIndex - b.firstIndex)
                .map(([name, subgroup]) => ({
                    name,
                    items: normalizedKeyword
                        ? subgroup.items.filter(item => item.displayName.toLowerCase().includes(normalizedKeyword))
                        : subgroup.items,
                    firstIndex: subgroup.firstIndex,
                }))
                .filter(subgroup => subgroup.items.length > 0);

            return {
                name: marketName,
                order: data.order,
                subgroups,
            };
        })
        .filter(group => group.subgroups.length > 0);
};

export type TMarketCatalogEntry = {
    /** Canonical market identity — the provider symbol code. */
    symbol: string;
    /** Trading Lab display label (prefix-stripped, identical to the dropdown). */
    name: string;
    /** Canonical Trading Lab category path: `market › submarket`. */
    groupLabel: string;
    status: TMarketStatus;
    statusLabel: string;
};

/**
 * Flatten the grouped catalog into an ordered, DEDUPLICATED union of market
 * identities. One entry per distinct canonical `symbol`, no matter how many
 * groups or contract types surface it; the first authoritative occurrence
 * fixes the position, and every compatibility field is carried through
 * unchanged (deduplication never discards a market-contract relationship).
 */
export const flattenMarketCatalog = (groups: TMarketCatalogGroup[]): TMarketCatalogEntry[] => {
    const bySymbol = new Map<string, TMarketCatalogEntry>();

    groups.forEach(group => {
        group.subgroups.forEach(subgroup => {
            subgroup.items.forEach(item => {
                const identity = item.symbol.symbol || item.symbol.underlying_symbol || '';
                if (!identity || bySymbol.has(identity)) return;
                bySymbol.set(identity, {
                    symbol: identity,
                    name: item.displayName,
                    groupLabel: `${group.name} › ${subgroup.name}`,
                    status: item.status.status,
                    statusLabel: item.status.label,
                });
            });
        });
    });

    return Array.from(bySymbol.values());
};

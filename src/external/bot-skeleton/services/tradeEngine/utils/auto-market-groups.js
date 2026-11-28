export const AUTO_MARKET_GROUP_KEYS = [
    'continuous_indices',
    'daily_reset_indices',
    'crash_boom',
    'jump_indices',
    'range_break_indices',
    'step_indices',
    'forex_basket',
    'commodity_basket',
];

export const DEFAULT_AUTO_MARKET_GROUPS = Object.freeze({
    continuous_indices: true,
    daily_reset_indices: true,
    crash_boom: true,
    jump_indices: true,
    range_break_indices: true,
    step_indices: true,
    forex_basket: true,
    commodity_basket: true,
    include_1s_indices: true,
});

export const normalizeAutoMarketGroups = value => {
    const source = value && typeof value === 'object' ? value : {};
    return Object.fromEntries(
        Object.entries(DEFAULT_AUTO_MARKET_GROUPS).map(([key, defaultValue]) => [
            key,
            source[key] === undefined ? defaultValue : source[key] !== false,
        ])
    );
};

const symbolCode = symbol => String(symbol?.underlying_symbol || symbol?.symbol || symbol?.symbol_code || '');
const symbolText = symbol =>
    [
        symbol?.market,
        symbol?.market_display_name,
        symbol?.submarket,
        symbol?.submarket_display_name,
        symbol?.display_name,
        symbol?.underlying_symbol_name,
        symbolCode(symbol),
    ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

export const getAutoMarketGroup = symbol => {
    const submarket = String(symbol?.submarket || '').toLowerCase();
    const code = symbolCode(symbol);
    const text = symbolText(symbol);

    if (submarket === 'random_daily' || /^(?:rdbear|rdbull)$/i.test(code)) return 'daily_reset_indices';
    if (submarket === 'crash_index' || /^(?:boom|crash)/i.test(code)) return 'crash_boom';
    if (submarket === 'jump_index' || /^jd\d+/i.test(code)) return 'jump_indices';
    if (['range_index', 'range_break'].includes(submarket) || /^rb\d+/i.test(code)) return 'range_break_indices';
    if (submarket === 'step_index' || /^stprng/i.test(code)) return 'step_indices';
    if (submarket === 'commodity_basket' || /^wldxau$/i.test(code) || text.includes('commodity basket')) {
        return 'commodity_basket';
    }
    if (submarket === 'forex_basket' || /^wld(?:aud|eur|gbp|usd)$/i.test(code) || text.includes('forex basket')) {
        return 'forex_basket';
    }
    if (
        submarket === 'random_index' ||
        /^r_\d+/i.test(code) ||
        /^1hz\d+v$/i.test(code) ||
        text.includes('continuous indices')
    ) {
        return 'continuous_indices';
    }
    return '';
};

export const isOneSecondContinuousIndex = symbol =>
    /^1hz\d+v$/i.test(symbolCode(symbol)) || /\(1s\)|\b1s\b/i.test(symbolText(symbol));

export const isAutoMarketGroupEnabled = (symbol, selection) => {
    const normalized = normalizeAutoMarketGroups(selection);
    const group = getAutoMarketGroup(symbol);
    if (!group || !normalized[group]) return false;
    return !(
        group === 'continuous_indices' &&
        normalized.include_1s_indices === false &&
        isOneSecondContinuousIndex(symbol)
    );
};

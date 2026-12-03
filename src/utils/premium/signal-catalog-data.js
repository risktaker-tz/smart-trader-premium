const { normalizeContractFamilies } = require('../../lib/range-trader/contract-catalog');

const SYMBOL_PATTERN = /^[A-Za-z0-9_]{2,40}$/;

const readSignalMarkets = response => {
    if (!Array.isArray(response.active_symbols)) throw new Error('Deriv returned no market catalog.');
    const seen = new Map();
    for (const row of response.active_symbols) {
        const symbol = row.underlying_symbol ?? row.symbol;
        if (!SYMBOL_PATTERN.test(symbol ?? '') || Number(row.is_trading_suspended) || seen.has(symbol)) continue;
        seen.set(symbol, {
            symbol,
            label: row.underlying_symbol_name ?? row.display_name ?? symbol,
            market: row.market,
            market_display_name: row.market_display_name,
            submarket: row.submarket,
            submarket_display_name: row.submarket_display_name,
        });
    }
    if (!seen.size) throw new Error('Deriv returned an empty market catalog.');
    return { markets: [...seen.values()] };
};

const readSignalContractFamilies = response => {
    if (!Array.isArray(response.contracts_for?.available)) throw new Error('Deriv returned no contract catalog.');
    return { families: normalizeContractFamilies(response.contracts_for.available) };
};

module.exports = { readSignalMarkets, readSignalContractFamilies, SYMBOL_PATTERN };

const assert = require('node:assert/strict');
const { test } = require('node:test');
const p = require('../../src/lib/range-trader/gold-rise-fall.js');
const gold = { underlying_symbol: 'frxXAUUSD', exchange_is_open: 1, is_trading_suspended: 0 };
const row = (type, changes = {}) => ({
    underlying_symbol: 'frxXAUUSD', contract_type: type, contract_category: 'callput', expiry_type: 'intraday',
    min_contract_duration: '5m', max_contract_duration: '1d', ...changes,
});
const provider = available => ({ contracts_for: { available } });

test('only the exact open Gold row can authorize a fresh quote', () => {
    assert.equal(p.goldMarketIsOpen({ active_symbols: [gold] }), true);
    assert.equal(p.goldMarketIsOpen({ active_symbols: [{ ...gold, underlying_symbol: 'R_100' }] }), false);
    assert.equal(p.goldMarketIsOpen({ active_symbols: [{ ...gold, underlying_symbol: 'frxxauusd' }] }), false);
    assert.equal(p.goldMarketIsOpen({ active_symbols: [{ ...gold, exchange_is_open: 0 }] }), false);
    assert.equal(p.goldMarketIsOpen({ active_symbols: [{ ...gold, is_trading_suspended: 1 }] }), false);
    assert.equal(p.goldMarketIsOpen({ active_symbols: [gold, gold] }), false);
});

test('exact strict CALL/PUT, 300-second floor, provider range and unit regime', () => {
    assert.equal(p.goldDirection('rise'), 'CALL');
    assert.equal(p.goldDirection('fall'), 'PUT');
    assert.equal(p.goldDirection('over'), null);
    const catalog = p.goldCatalog(provider([
        row('CALL'), row('PUT'), row('CALLE'), row('PUTE'),
        row('HIGHER'), row('CALL', { underlying_symbol: 'R_100' }),
        row('PUT', { expiry_type: 'daily', min_contract_duration: '1d', max_contract_duration: '365d' }),
    ]));
    assert.equal(catalog.length, 3);
    assert.equal(p.goldDurationSupported(catalog, 'CALL', 300, 's'), true);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 5, 'm'), true);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 299, 's'), false);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 4, 'm'), false);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 5.1, 'm'), false);
    assert.equal(p.goldDurationSupported(catalog, 'CALL', 10, 't'), false);
    assert.equal(p.goldDurationSupported(catalog, 'CALL', 1, 'd'), false);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 1, 'd'), true);
    assert.equal(p.goldDurationSupported(catalog, 'PUT', 5, 'm', 600), false);
});

test('Gold configurable server floor stays independent and fails safe', () => {
    assert.equal(p.goldMinimum(undefined), 300);
    assert.equal(p.goldMinimum('600'), 600);
    assert.equal(p.parseGoldMinimum('299'), null);
    assert.equal(p.parseGoldMinimum('600.5'), null);
    assert.equal(p.parseGoldMinimum('31536001'), null);
    assert.equal(p.GOLD_MIN_SETTING, 'premium_gold_min_autonomous_seconds');
});

test('closure and holiday hints avoid high-frequency retrying; a hint is not permission', () => {
    const hours = {
        times: { open: ['00:00:00', '23:00:00'], close: ['22:00:00', '23:59:59'] },
        trading_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        events: [{ dates: 'Fridays', descrip: 'Closes early (at 20:55)' }, { dates: '2026-12-25', descrip: 'Closed' }],
    };
    assert.equal(p.nextGoldRecheck(hours, Date.parse('2026-12-07T22:30:00Z')), Date.parse('2026-12-07T23:00:05Z'));
    assert.equal(p.nextGoldRecheck(hours, Date.parse('2026-12-11T21:00:00Z')), Date.parse('2026-12-14T00:00:05Z'));
    assert.equal(p.nextGoldRecheck(hours, Date.parse('2026-12-25T02:00:00Z')), Date.parse('2026-12-28T00:00:05Z'));
    const now = Date.parse('2026-12-07T15:30:00Z');
    assert.equal(p.nextGoldRecheck(hours, now), now + 15 * 60_000);
    assert.equal(p.goldMarketIsOpen(null), false);
});

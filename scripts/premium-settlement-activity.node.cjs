const assert = require('node:assert/strict');
const test = require('node:test');
const { settlementActivity } = require('../worker/src/settlement-activity.ts');

const previous = '2026-12-08T10:00:00Z';
const current = '2026-12-08T10:05:00Z';
const row = (id, session_id, settled_at, overrides = {}) => ({
    id, session_id, settled_at, profit: -3,
    broker_contracts: { stake: 3, status: 'settled', contract_type: 'CALL', symbol: 'R_100',
        bot_sessions: { currency: 'USD', status: 'ready', stop_reason: null, scheduled_entry: null,
            cumulative_pl: -3, take_profit: null, stop_loss: null, max_trades: null, trade_count: 1, ...overrides } },
});

test('reports actual stake and realized result, with only broker-backed next buys', () => {
    const rows = [row('2', 'one', current, { status: 'stopped', stop_reason: 'trade_limit' }), row('1', 'one', previous)];
    const [latest, first] = settlementActivity(rows, [], []);
    assert.equal(latest.action, 'Stopped · trade limit reached');
    assert.equal(first.action, 'Next trade bought');
    assert.equal(first.stake, 3);
    assert.equal(first.profit, -3);
    assert.equal(settlementActivity([rows[1]], [{ session_id: 'two', purchase_time: current }], [])[0].action,
        'Waiting for next entry · no purchase confirmed');
    assert.equal(settlementActivity([rows[1]], [{ session_id: 'one', purchase_time: current }], [])[0].action,
        'Next trade bought');
});

test('distinguishes a scheduled entry, a pending purchase and a terminal limit', () => {
    const pending = row('1', 'one', previous, { scheduled_entry: current });
    assert.equal(settlementActivity([pending], [], [], { now: Date.parse(previous) })[0].nextEntry, current);
    assert.equal(settlementActivity([pending], [], [{ session_id: 'one', status: 'in_flight' }])[0].action,
        'Next order processing · awaiting confirmation');
    const stopped = row('2', 'two', current, { status: 'stopped', stop_reason: 'purchase_control_or_limit', stop_loss: 3 });
    assert.equal(settlementActivity([stopped], [], [], { tradingLab: true })[0].action, 'Stopped · stop-loss reached');
    assert.equal(settlementActivity([stopped], [], [])[0].action, 'Stopped · new entry blocked by permissions or limits');
});

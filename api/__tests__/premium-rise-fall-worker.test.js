/** @jest-environment node */
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { TextDecoder, TextEncoder } = require('node:util');
const { URL } = require('node:url');
const ts = require('typescript');
const goldPolicy = require('../../src/lib/range-trader/gold-rise-fall.js');
const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS };
const compile = path => ts.transpileModule(fs.readFileSync(path, 'utf8'), { compilerOptions: options }).outputText;

const sutMoney = { exports: {} };
vm.runInNewContext(compile('src/pages/digit-trading-lab/trading-lab-money-management.ts'), sutMoney);
const config = {
    baseStake: 5, stakeMode: 'fixed', percentageStake: 10, takeProfit: 0, stopLoss: 0, tradeLimit: 0,
    mmType: 'martingale', mmParam: 2, stakeList: '', cwrRecoveryMode: 'none', cwrRecoveryMultiplier: 2,
    activationTrigger: 'loss', activationCount: 1, resetStakeEnabled: false,
    resetStakeTrigger: 'win', resetStakeCount: 1, resetStakeProfitMode: 'base_stake',
    resetStakeProfitThreshold: 1, duration: 30, unit: 'm', forceSync: false,
};
let now = 1796450000000;
function TestDate(value) { return new Date(value ?? now); }
TestDate.now = () => now;
TestDate.parse = Date.parse;

function Model() {
    const tables = { subscriptions: [{
        user_id: 'tester', status: 'active', starts_at: new Date(now - 86400000).toISOString(),
        expires_at: new Date(now + 365 * 86400000).toISOString(),
    }], app_settings: [{ key: 'premium_global_new_buys_enabled', value: 'true' }], bot_sessions: [], deriv_connections: [], broker_contracts: [], trade_intents: [], trade_settlements: [], premium_signal_lab_layers: [], premium_signal_lab_signals: [] };
    let serial = 0;
    function from(table) {
        let filters = [];
        let change, isInsert = false, range = null, list = false;
        const query = {
            select: () => query,
            eq: (key, value) => { filters.push(row => key.split('.').reduce((item, column) => item?.[column], row) === value); return query; },
            is: (key, value) => query.eq(key, value),
            in: (key, values) => { filters.push(row => values.includes(row[key])); return query; },
            upsert: record => { isInsert = true; change = record; return query; },
            update: fields => { change = fields; return query; },
            order: () => query,
            range: (low, high) => { range = [low, high]; list = true; return query; },
            maybeSingle: () => query,
            single: () => query,
            then: res => {
                let rows = tables[table].filter(row => filters.every(test => test(row)));
                if (isInsert) {
                    const found = rows.find(row => row.loginid === change.loginid && row.broker_contract_id === change.broker_contract_id);
                    if (!found) tables[table].push({ id: 'row-' + ++serial, status: 'open', ...change });
                    return Promise.resolve(res({ data: null }));
                }
                if (change) rows.forEach(row => Object.assign(row, change));
                if (range) rows = rows.slice(range[0], range[1] + 1);
                return Promise.resolve(res({ data: list ? rows.map(row => ({...row})) : rows[0] ? { ...rows[0] } : null }));
            },
        };
        return query;
    }
    async function rpc(name, args) {
        const session = tables.bot_sessions.find(row => row.id === args.p_session_id);
        if (name === 'fn_is_trading_enabled' || name === 'fn_has_active_subscription') {
            return { data: true };
        }
        if (name === 'fn_premium_purchase_authorization_linked') {
            const expiry = tables.subscriptions.find(row => row.status === 'active' && row.user_id === args.p_user_id &&
                Date.parse(row.starts_at) <= now && Date.parse(row.expires_at) > now)?.expires_at;
            if (!expiry) return { data: { reason: 'expired' } };
            // Reuse the existing fixture permission decision so tests can deny a
            // previously claimed order before its actual wire call.
            const { data: allowed } = await model.rpc('fn_premium_existing_bot_dispatch_allowed', {
                ...args, p_signal_lab: args.p_engine === 'signal_lab',
            });
            if (!allowed) return { data: { reason: 'denied' } };
            const setting = key => tables.app_settings.find(row => row.key === key)?.value;
            if (setting('premium_global_new_buys_enabled') !== 'true' || setting('premium_autonomous_enabled') === 'false') {
                return { data: { reason: 'purchase_paused' } };
            }
            return { data: { expires_at: expiry } };
        }
        if (name === 'fn_premium_existing_bot_dispatch_allowed') {
            const layer = tables.premium_signal_lab_layers.find(row => row.session_id === args.p_session_id);
            const running = session && session.generation === args.p_expected_generation &&
                ['ready', 'running', 'waiting_contract'].includes(session.status);
            return { data: Boolean(running && (!args.p_signal_lab || (layer && !layer.premium_signal_lab_groups.stop_reason))) };
        }
        if (name === 'fn_request_stop') {
            session.stop_reason = args.p_reason;
            session.status = 'stopped';
            session.generation++;
            return { data: { success: true } };
        }
        if (['fn_claim_premium_rise_fall_purchase', 'fn_claim_premium_signal_lab_purchase'].includes(name)) {
            if (session.status === 'stopped' || session.generation !== args.p_expected_generation ||
                session.trade_count !== args.p_expected_trade_count) return { data: null };
            const data = { id: 'intent-' + ++serial, session_id: session.id, status: 'in_flight' };
            tables.trade_intents.push(data);
            session.status = 'waiting_contract';
            return { data };
        }
        if (['fn_settle_premium_rise_fall', 'fn_settle_premium_signal_lab'].includes(name)) {
            const row = tables.broker_contracts.find(row => row.broker_contract_id === args.p_broker_contract_id);
            if (row.status !== 'open') return { data: false };
            row.status = 'settled';
            tables.trade_settlements.push({ session_id: session.id, loginid: session.loginid, profit: args.p_profit });
            session.trade_count++;
            if (name === 'fn_settle_premium_signal_lab') {
                const period = session.duration_seconds * 1000;
                session.scheduled_entry = new Date(session.strategy_config.signal_force_layer_v2 ? now : (Math.floor(now / period) + 1) * period).toISOString();
            }
            if (args.p_sold) session.status = 'stopped';
            return { data: true };
        }
        throw new Error(name);
    }
    const model = { tables, from, rpc: (name, args) => {
        const result = rpc(name, args);
        result.abortSignal = () => result;
        return result;
    } };
    return model;
}

function setup() {
    const db = Model();
    const buys = [], sales = [];
    let loseSaleAcknowledgement = false;
    const contractStatuses = new Map();
    const settledHistory = new Map();
    let lostAck = false;
    let balanceError;
    let quoteError, matchFixedExpiry = false;
    let afterAuthorization;
    const proposals = [];
    const goldRequests = [];
    let goldOpen = true;
    let goldMinimum = '300';
    let goldCatalog = [{
        underlying_symbol: 'frxXAUUSD', contract_type: 'CALL', contract_category: 'callput',
        expiry_type: 'intraday', min_contract_duration: '5m', max_contract_duration: '1d',
    }];
    const deriv = {
        connectAuthenticatedSocket: async () => ({close(){}}),
        sendDeriv: async (_socket, payload) => {
            goldRequests.push(payload);
            if (payload.active_symbols) return { active_symbols: [{ underlying_symbol: 'frxXAUUSD',
                exchange_is_open: goldOpen ? 1 : 0, is_trading_suspended: 0 }] };
            if (payload.contracts_for === 'frxXAUUSD') return { contracts_for: { available: goldCatalog } };
            if (payload.trading_times) return {};
            throw new Error('Unexpected Gold market-data request');
        },
        getBalance: async () => { if (balanceError) throw balanceError; return 200; },
        getProposal: async (creds, input) => {
            proposals.push(input);
            const rejection = typeof quoteError === 'function' ? quoteError(input) : quoteError;
            if (rejection) throw rejection;
            if (input.force_sync_exact) {
                const period = input.force_sync_period_seconds * 1_000;
                const expiry = (Math.floor((input.force_sync_start_ms ?? now) / period) + 1) * period;
                return { id: 'quote', ask_price: input.amount, expiry_time: expiry, target_expiry_time: expiry };
            }
            return { id: 'quote', ask_price: input.amount, expiry_time: matchFixedExpiry && input.date_expiry ? input.date_expiry * 1000 : now + 1800000 };
        },
        buyContract: async (creds, input) => {
            let authorization;
            try { authorization = await input.authorize(); } catch { authorization = { reason: 'unavailable' }; }
            afterAuthorization?.();
            const expiresAt = authorization?.expiresAt;
            if (!Number.isFinite(expiresAt) || expiresAt <= now) {
                throw Object.assign(new Error('Not submitted.'), {
                    purchaseAuthorization: authorization.reason ?? 'expired',
                });
            }
            const id = String(101 + buys.length);
            buys.push({ id, stake: input.max_price, account: creds.loginid });
            if (lostAck) throw new Error('timeout');
            contractStatuses.set(id, { contract_id: id, status: 'open', profit: null, expiry_time: now + 1800000 });
            return { contract_id: id, buy_price: input.max_price, purchase_time: now };
        },
        getContractStatus: async (_, id) => {
            const value = contractStatuses.get(id);
            if (!value) throw new Error('Unknown broker contract');
            return value;
        },
        getSettledContract: async (_, id) => settledHistory.get(id) ?? null,
        quoteEarlySale: async (_creds, _id, { useOpenBid }) => {
            assert.equal(useOpenBid, true);
            return { sell_price: 2 };
        },
        sellContract: async (creds, { contract_id, price }) => {
            sales.push({ contract_id, price, account: creds.loginid });
            if (loseSaleAcknowledgement) throw new Error('Lost sale acknowledgement');
            contractStatuses.set(contract_id, { contract_id, status: 'sold', profit: -3 });
            return { contract_id, sold_for: 2 };
        },
    };
    // Jest’s DOM AbortSignal may not implement timeout(); the Worker uses the platform API.
    const timerPolicy = { module: { exports: {} }, Date: TestDate, AbortSignal: vm.runInThisContext('AbortSignal') };
    vm.runInNewContext(fs.readFileSync('api/_premium_handlers/_purchase_authorization.js', 'utf8'), timerPolicy);
    const program = {
        exports: {},
        Response: { json: (data, { status = 200 } = {}) => ({ data, status, ok: status < 400, clone() { return this; } }) },
        Date: TestDate,
        crypto: require('node:crypto').webcrypto,
        require: path => {
            if (path === 'cloudflare:workers') return { DurableObject: class { constructor(ctx, bindings) { this.ctx = ctx; this.env = bindings; } } };
            if (path.endsWith('_deriv.js')) return deriv;
            if (path.endsWith('_purchase_authorization.js')) return timerPolicy.module.exports;
            if (path.endsWith('_prem.js')) return { serviceClient: () => db, decryptSecret: () => 'fixture',
                getAppSettings: async () => ({ premium_gold_min_autonomous_seconds: goldMinimum }) };
            if (path.endsWith('/gold-rise-fall.js')) return goldPolicy;
            if (path.endsWith('_signal_lab_schedule.js')) return { SIGNAL_LAB_MIN_SECONDS: 300 };
            return sutMoney.exports;
        },
    };
    vm.runInNewContext(compile('worker/src/rise-fall-session.ts'), program);
    function session(id, isVirtual, signalEntry) {
        const loginid = isVirtual ? 'VR123456' : 'CR123456';
        const data = {
            id, user_id: 'tester', deriv_connection_id: 'connection-' + id, loginid, is_virtual: isVirtual,
            status: 'ready', strategy_key: 'rise_fall_settlement', currency: 'USD', symbol: 'TEST', contract_type: 'CALL', generation: 0,
            trade_count: 0, base_stake: 5, duration_seconds: 1800, max_trades: 2, strategy_config: config,
        };
        if (signalEntry != null) {
            data.strategy_key = 'signal_lab_rise_fall';
            data.scheduled_entry = new Date(signalEntry).toISOString();
            db.tables.premium_signal_lab_layers.push({
                session_id: id, premium_signal_lab_groups: { stop_reason: null },
            });
        }
        db.tables.bot_sessions.push(data);
        db.tables.deriv_connections.push({
            id: data.deriv_connection_id, user_id: data.user_id, loginid, is_virtual: isVirtual,
            currency: 'USD', status: 'active', revoked_at: null,
        });
        const state = new Map();
        let alarm = null;
        const ctx = { storage: {
            get: async k => state.get(k), put: async (k, v) => state.set(k, v),
            delete: async k => state.delete(k), getAlarm: async () => alarm,
            setAlarm: async ms => { alarm = ms; }, deleteAlarm: async () => { alarm = null; },
        }};
        const Executor = signalEntry == null ? program.exports.RiseFallSession : program.exports.SignalLabSession;
        let worker = new Executor(ctx, {});
        return {
            state: data, get alarm() { return alarm; }, restart() { worker = new Executor(ctx, {}); },
            tick: async () => { alarm = null; return worker.alarm(); },
            command: (action, extra) => worker.fetch({ json: async () => ({ action, id, ...extra }) }),
        };
    }
    return { db, session, buys, sales, contractStatuses, settledHistory, proposals, goldRequests,
        loseSaleAcknowledgement() { loseSaleAcknowledgement = true; },
        setGoldOpen(v) { goldOpen = v; }, setGoldMinimum(v) { goldMinimum = v; }, setGoldCatalog(v) { goldCatalog = v; },
        setAfterAuthorization(fn) { afterAuthorization = fn; }, matchFixedExpiry() { matchFixedExpiry = true; },
        setBalanceError(e) { balanceError = e; }, setQuoteError(e) { quoteError = e; }, setLostAck(value) { lostAck = value; } };
}

test('Rise/Fall Worker isolates settlements and stops and blocks a second buy when the first outcome is unknown', async () => {
    const env = setup();
    const a = env.session('A', true);
    const b = env.session('B', false);
    await a.command('arm');
    await b.command('arm');
    await Promise.all([a.tick(), b.tick()]);
    assert.equal(env.buys.length, 2);
    assert.equal(a.alarm, now + 1800000);
    assert.equal(b.alarm, now + 1800000);
    const resolve = (account, settlement) => {
        const id = env.buys.find(buy => buy.account === account).id;
        env.contractStatuses.set(id, { contract_id: id, ...settlement });
    };
    now += 1800000;
    resolve('VR123456', { status: 'lost', profit: -5 });
    resolve('CR123456', { status: 'won', profit: 4 });
    await env.db.rpc('fn_request_stop', { p_session_id: 'B' });
    a.restart();
    await Promise.all([a.tick(), b.tick()]);
    assert.deepEqual(env.buys.map(buy => buy.stake), [5, 5, 10]);
    assert.equal(a.state.trade_count, 1);
    assert.equal(b.state.trade_count, 1);
    assert.equal(b.alarm, null);
    const open = env.db.tables.broker_contracts.find(row => row.session_id === 'A' && row.status === 'open');
    const sale = await a.command('sell', { contract: open.id, price: 2 });
    assert.equal(sale.ok, true);
    await a.tick();
    assert.equal(env.buys.length, 3);
    assert.equal(a.state.trade_count, 2);
    assert.equal(a.state.status, 'stopped');

    const c = env.session('C', true);
    env.setLostAck(true);
    await c.command('arm');
    await c.tick();
    assert.equal(env.buys.length, 4);
    c.restart();
    await c.tick();
    assert.equal(env.buys.length, 4);
    assert.equal(c.state.status, 'stopped');
    assert.equal(c.alarm, null);
});

test('Rise/Fall starts separate layers with no configured trade cap and with a limit above two', async () => {
    const env = setup();
    const layers = Array.from({ length: 4 }, (_, index) => env.session(`layer-${index}`, index % 2 === 0));
    layers.forEach((layer, index) => {
        const tradeLimit = index % 2 === 0 ? 0 : 5;
        layer.state.max_trades = tradeLimit;
        layer.state.strategy_config = { ...layer.state.strategy_config, tradeLimit };
    });
    await Promise.all(layers.map(layer => layer.command('arm')));
    await Promise.all(layers.map(layer => layer.tick()));
    assert.equal(env.buys.length, 4);
    assert.deepEqual(env.buys.map(buy => buy.account).sort(), ['CR123456', 'CR123456', 'VR123456', 'VR123456']);
});

test('the Rise/Fall resale quote comes from the open bid, even when the settled sell price is absent', async () => {
    const contract = { contract_id: 101, status: 'open', bid_price: '2.50', sell_price: null, is_valid_to_sell: 1 };
    class FixtureSocket extends EventTarget {
        constructor() {
            super();
            queueMicrotask(() => this.dispatchEvent(new Event('open')));
        }
        send(payload) {
            const request = JSON.parse(payload);
            assert.equal(request.proposal_open_contract, 1);
            assert.equal(request.contract_id, 101);
            queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', {
                data: JSON.stringify({ req_id: request.req_id, proposal_open_contract: contract }),
            })));
        }
        close() {}
    }
    const context = {
        module: { exports: {} }, require: () => goldPolicy, process: { env: {} }, URL, setTimeout, clearTimeout, WebSocket: FixtureSocket,
        fetch: async () => ({ ok: true, json: async () => ({ url: 'wss://fixture.example' }) }),
    };
    vm.runInNewContext(fs.readFileSync('api/_premium_handlers/_deriv.js', 'utf8'), context);
    const { quoteEarlySale } = context.module.exports;
    const credentials = { token: 'fixture', loginid: 'fixture' };
    assert.equal((await quoteEarlySale(credentials, 101, { useOpenBid: true })).sell_price, 2.5);
    contract.bid_price = '8.75';
    assert.equal((await quoteEarlySale(credentials, 101, { useOpenBid: true })).sell_price, 8.75);
    contract.is_valid_to_sell = 0;
    assert.equal(await quoteEarlySale(credentials, 101, { useOpenBid: true }), null);
});

test('Force Sync aligns an eligible loss re-entry in the same alarm cycle', async () => {
    const env = setup();
    const layer = env.session('force-sync', true);
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    await layer.command('arm');
    await layer.tick();
    assert.equal(env.proposals[0].force_sync_period_seconds, 1800);
    const first = env.buys[0].id;

    now += 1800000;
    env.contractStatuses.set(first, { contract_id: first, status: 'lost', profit: -5 });
    await layer.tick();
    assert.equal(env.buys.length, 2);
    assert.equal(env.proposals[1].force_sync_period_seconds, 1800);
    assert.equal(env.buys[1].stake, 10);
});

test('Force Sync aligns an eligible re-entry after a win', async () => {
    const env = setup();
    const layer = env.session('force-sync-win', false);
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    await layer.command('arm');
    await layer.tick();
    const first = env.buys[0].id;

    now += 1800000;
    env.contractStatuses.set(first, { contract_id: first, status: 'won', profit: 4 });
    await layer.tick();
    assert.equal(env.buys.length, 2);
    assert.equal(env.proposals[1].force_sync_period_seconds, 1800);
    assert.equal(env.buys[1].stake, 5);
});

test('an expired contract missing from open-contract status settles once from exact broker history', async () => {
    const env = setup();
    const layer = env.session('overdue', true);
    layer.state.strategy_config = { ...layer.state.strategy_config, tradeLimit: 1 };
    await layer.command('arm');
    await layer.tick();
    const id = env.buys[0].id;
    const expiry = layer.alarm;
    env.contractStatuses.delete(id);
    env.settledHistory.set('different-contract', { status: 'won', is_settled: true, profit: 4 });
    now = expiry;
    await layer.tick();
    assert.equal(layer.state.trade_count, 0);
    assert.equal(layer.alarm, expiry + 2000);
    now = layer.alarm;
    env.settledHistory.set(id, { contract_id: id, status: 'lost', is_settled: true, profit: -5, sell_price: 0, sell_time: expiry });
    await layer.tick();
    assert.equal(env.db.tables.trade_settlements[0].profit, -5);
    assert.equal(layer.state.trade_count, 1);
    assert.equal(layer.state.status, 'stopped');
    assert.equal(env.buys.length, 1);
    await layer.tick();
    assert.equal(env.db.tables.trade_settlements.length, 1);
});

test('settlement history uses actual resale proceeds and the exact broker contract ID', async () => {
    const context = { module: { exports: {} }, require: () => goldPolicy, process: { env: {} }, URL, setTimeout, clearTimeout };
    vm.runInNewContext(fs.readFileSync('api/_premium_handlers/_deriv.js', 'utf8'), context);
    const { getSettledContract } = context.module.exports;
    class FixtureSocket extends EventTarget {
        send(payload) {
            const request = JSON.parse(payload);
            assert.equal(request.profit_table, 1);
            assert.equal(request.sort, 'DESC');
            assert.equal(request.date_from, '1796449999');
            queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({
                req_id: request.req_id,
                profit_table: { transactions: [
                    { contract_id: 101, buy_price: 5, sell_price: 10, payout: 10 },
                    { contract_id: 102, buy_price: '5', sell_price: '0', payout: 10, sell_time: 1796450300 },
                ] },
            }) })));
        }
    }
    const socket = new FixtureSocket();
    const timing = { purchaseTime: 1796450000000, expiryTime: 1796450300000 };
    const result = await getSettledContract({}, '102', timing, socket);
    assert.equal(result.profit, -5);
    assert.equal(result.payout, 0);
    assert.equal(result.status, 'lost');
    assert.equal(await getSettledContract({}, '103', timing, socket), null);
});


test.each([
 ['take profit', { takeProfit: 6 }, [3, 3]],
 ['stop loss', { stopLoss: 8 }, [-4, -4]],
 ['trade cap', { tradeLimit: 2 }, [1, -1]],
])('continues server-side below the %s threshold, then stops when it is reached', async (_name, thresholds, profits) => {
 const env = setup();
 const layer = env.session('threshold', true);
 layer.state.strategy_config = { ...layer.state.strategy_config, ...thresholds };
 layer.state.max_trades = thresholds.tradeLimit ?? 0;
 await layer.command('arm');
 await layer.tick();
 assert.equal(env.buys.length, 1);
 for (let i = 0; i < profits.length; i++) {
   const id = env.buys[i].id;
   now = layer.alarm;
   env.contractStatuses.set(id, {contract_id:id, status:profits[i] > 0 ? 'won' : 'lost', profit:profits[i], is_settled:true});
   layer.restart();
   await layer.tick();
   assert.equal(layer.state.trade_count, i + 1);
   assert.equal(env.buys.length, 2);
 }
 assert.equal(layer.state.status, 'stopped');
 assert.equal(env.db.tables.trade_settlements.length, 2);
});

test('a stale unbought Force Sync Start cannot enter a later candle', async () => {
    const env = setup();
    const layer = env.session('late', true);
    layer.state.created_at = new Date(now - 61_000).toISOString();
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    await layer.command('arm');
    await layer.tick();
    assert.equal(layer.state.status, 'stopped');
    assert.equal(env.buys.length, 0);
    assert.equal(env.proposals.length, 0);
});
test('an in-window first Force Sync quote is anchored to the accepted Start time', async () => {
    const env = setup();
    const layer = env.session('current', true);
    layer.state.created_at = new Date(now - 500).toISOString();
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    await layer.command('arm');
    await layer.tick();
    assert.equal(env.proposals[0].force_sync_start_ms, now - 500);
    assert.equal(env.buys.length, 1);
});
test('a transient pre-buy failure exposes the connection stage and retries within the original window', async () => {
    const env = setup();
    const layer = env.session('retry-entry', true);
    layer.state.created_at = new Date(now).toISOString();
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    env.setBalanceError(Object.assign(new Error('network fixture'), { brokerStage: 'deriv_websocket' }));
    await layer.command('arm');
    await layer.tick();
    assert.equal(layer.state.last_error, 'rise_fall_connection');
    assert.equal(layer.alarm, now + 3000);
    assert.equal(env.buys.length, 0);
    env.setBalanceError(null);
    now = layer.alarm;
    await layer.tick();
    assert.equal(env.buys.length, 1);
    assert.equal(layer.state.last_error, null);
});

test.each([
    [{ derivCode: 'ForceSyncExpiryPassed' }, 'rise_fall_start_expired'],
    [{ derivCode: 'ContractBuyValidationError', syncWindowTooShort: true }, 'rise_fall_start_expired'],
    [{ derivCode: 'ContractBuyValidationError' }, 'rise_fall_sync_rejected'],
])('classifies a rejected Force Sync quote without buying or rolling forward (%j)', async (error, reason) => {
    const env = setup();
    const layer = env.session('rejected-sync', true);
    layer.state.created_at = new Date(now - 500).toISOString();
    layer.state.strategy_config = { ...layer.state.strategy_config, forceSync: true };
    env.setQuoteError(error);
    await layer.command('arm');
    await layer.tick();
    assert.equal(layer.state.stop_reason, reason);
    assert.equal(env.buys.length, 0);
    assert.equal(layer.alarm, null);
});

test('a passive resale request reads the existing offer without selling or rearming', async () => {
    const env = setup();
    const layer = env.session('passive-offer', true);
    await layer.command('arm');
    await layer.tick();
    const open = env.db.tables.broker_contracts[0];
    const alarm = layer.alarm;
    const [first, second] = await Promise.all([
        layer.command('quote', { contract: open.id }),
        layer.command('quote', { contract: open.id }),
    ]);
    assert.equal(first.data.quote.sell_price, 2);
    assert.equal(second.data.quote.sell_price, 2);
    assert.equal(env.buys.length, 1);
    assert.equal(layer.state.status, 'waiting_contract');
    assert.equal(layer.alarm, alarm);
});

test('socket close resolves the pending read as a retryable transport error, not a broker rejection', async () => {
    class FixtureSocket extends EventTarget {
        send() { queueMicrotask(() => this.dispatchEvent(new Event('close'))); }
    }
    const context = { module: { exports: {} }, require: () => goldPolicy, process: { env: {} }, setTimeout, clearTimeout };
    vm.runInNewContext(fs.readFileSync('api/_premium_handlers/_deriv.js', 'utf8'), context);
    await assert.rejects(context.module.exports.getBalance({}, Promise.resolve(new FixtureSocket())), error =>
        error.brokerStage === 'deriv_websocket' && !error.derivCode);
});


test('confirmed Signal Lab resale uses the displayed minimum and stops only its own layer', async () => {
    const env = setup();
    const layer = env.session('sale-demo', true, now);
    const other = env.session('untouched-real', false, now);
    await layer.command('arm');
    await layer.tick();
    const position = env.db.tables.broker_contracts[0];
    const offer = (await layer.command('quote', { contract: position.id })).data;
    expect(offer).toMatchObject({ quote: { sell_price: 2 }, offer_id: expect.any(String) });
    expect(env.sales).toHaveLength(0);
    expect((await layer.command('sell', { contract: position.id, price: 1, offer: offer.offer_id })).status).toBe(409);
    expect((await layer.command('sell', { contract: position.id, price: 2, offer: 'forged' })).status).toBe(409);
    expect(env.sales).toHaveLength(0);
    const result = await layer.command('sell', { contract: position.id, price: 2, offer: offer.offer_id });
    expect(result).toMatchObject({ status: 200, data: { sold: true } });
    expect(layer.state.stop_reason).toBe('manual_sale');
    expect(other.state.status).toBe('ready');
    expect(env.sales).toEqual([{ contract_id: position.broker_contract_id, price: 2, account: 'VR123456' }]);
    expect((await layer.command('sell', { contract: position.id, price: 2, offer: offer.offer_id })).status).toBe(409);
    await layer.tick();
    expect(env.buys).toHaveLength(1);
    expect(env.db.tables.trade_settlements).toHaveLength(1);
    expect(layer.alarm).toBeNull();
});

test('uncertain Signal Lab resale stays fenced, including after a worker restart', async () => {
    const env = setup();
    const layer = env.session('sale-real-pending', false, now);
    await layer.command('arm');
    await layer.tick();
    env.loseSaleAcknowledgement();
    const position = env.db.tables.broker_contracts[0];
    const offer = (await layer.command('quote', { contract: position.id })).data;
    const first = await layer.command('sell', { contract: position.id, price: 2, offer: offer.offer_id });
    expect(first).toMatchObject({ status: 502, data: { code: 'sale_outcome_unknown' } });
    layer.restart();
    expect(await layer.command('quote', { contract: position.id })).toMatchObject({ status: 409, data: { code: 'sale_outcome_unknown' } });
    expect(await layer.command('sell', { contract: position.id, price: 2, offer: offer.offer_id }))
        .toMatchObject({ status: 409, data: { code: 'sale_outcome_unknown' } });
    expect(env.sales).toEqual([{ contract_id: position.broker_contract_id, price: 2, account: 'CR123456' }]);
    expect(env.buys).toHaveLength(1);
});

test('Signal Lab resale API binds the logged-in member, original account, and exact offer', async () => {
    const db = Model();
    const id = '00000000-0000-4000-8000-000000000011';
    const contract = '00000000-0000-4000-8000-000000000012';
    const offer = '00000000-0000-4000-8000-000000000013';
    db.tables.premium_signal_lab_layers.push({ session_id: id, user_id: 'owner',
        bot_sessions: { user_id: 'owner', strategy_key: 'signal_lab_rise_fall', loginid: 'VR123456' } });
    db.tables.broker_contracts.push({ id: contract, session_id: id, user_id: 'owner', loginid: 'VR123456', status: 'open' });
    let member = 'intruder';
    const api = {
        exports: {}, TextDecoder, URL,
        Response: { json: (data, { status = 200 } = {}) => ({ data, status, ok: status < 400 }) },
        require: path => path.endsWith('_prem.js')
            ? { consumeRateLimit: () => ({ allowed: true }), getUserFromRequest: async () => ({ id: member }), serviceClient: () => db } : {},
    };
    vm.runInNewContext(compile('worker/src/signal-lab-runs-api.ts'), api);
    const dispatched = [];
    const namespace = { idFromName: value => value, get: key => ({ fetch: async (_, req) => {
        expect(key).toBe(id);
        const command = JSON.parse(req.body);
        dispatched.push(command);
        return { ok: true, status: 200, json: async () => command.action === 'quote'
            ? { quote: { sell_price: 2, contract_id: 'broker-private' }, offer_id: offer }
            : { sold: true } };
    } }) };
    const post = body => api.exports.handleSignalLabRuns({
        url: 'https://test.invalid/premium/api/premium/signal-lab-runs', method: 'POST', headers: { get: () => null },
        body: { getReader: () => {
            let sent = false;
            return { read: async () => {
                if (sent) return { done: true };
                sent = true;
                return { value: new TextEncoder().encode(JSON.stringify(body)), done: false };
            }, releaseLock() {} };
        } },
    }, namespace);
    const payload = { action: 'resale_sell', id, contract_id: contract, offer_id: offer, price: 2, account_loginid: 'VR123456' };
    expect((await post(payload)).status).toBe(404);
    member = 'owner';
    expect((await post({ ...payload, account_loginid: 'CR123456' })).status).toBe(409);
    expect((await post({ ...payload, contract_id: offer })).status).toBe(409);
    expect((await post({ ...payload, price: 0 })).status).toBe(400);
    expect((await post({ ...payload, offer_id: undefined })).status).toBe(400);
    expect(dispatched).toHaveLength(0);
    expect(await post(payload)).toMatchObject({ status: 200, data: { sold: true } });
    expect(dispatched).toEqual([{ id, action: 'sell', contract, price: 2, offer }]);
    const quote = await post({ action: 'resale_quote', id, contract_id: contract, account_loginid: 'VR123456' });
    expect(quote.data).toEqual({ quote: { sell_price: 2 }, offer_id: offer });
});

test('Signal Lab sleeps until entry, then waits for settlement and the next boundary', async () => {
    const env = setup();
    const due = now + 300_000;
    const a = env.session('signal', true, due);
    await a.command('arm');
    expect(a.alarm).toBe(due);
    await a.tick();
    expect(env.buys).toHaveLength(0);
    expect(a.alarm).toBe(due);
    now = due;
    await a.tick();
    expect(env.buys).toHaveLength(1);
    expect(a.alarm).toBe(due + 1800000);
    env.contractStatuses.set(env.buys[0].id, { contract_id: env.buys[0].id, status: 'won', profit: 1 });
    now = a.alarm;
    await a.tick();
    expect(a.state.trade_count).toBe(1);
    expect(a.alarm).toBeGreaterThan(now);
    expect(env.buys).toHaveLength(1);
});

test.each([[1, 'd', 86400, true], [15, 'm', 900, false]])('new Force Sync layer uses the selected %i%s boundary and full duration only after settlement', async (duration, unit, seconds, isVirtual) => {
    now = 1796774400000 + 60_000; // fixed UTC boundary with sufficient room
    const env = setup();
    env.matchFixedExpiry();
    const boundary = (Math.floor(now / (seconds * 1000)) + 1) * seconds * 1000;
    const layer = env.session('explicit-force-layer', isVirtual, now);
    layer.state.duration_seconds = seconds;
    layer.state.strategy_config = { ...config, duration, unit, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: boundary / 1000, signal_duration_override: true };
    await layer.command('arm');
    expect(layer.alarm).toBe(now);
    await layer.tick();
    expect(env.buys).toHaveLength(1);
    expect(env.proposals[0]).toMatchObject({ date_expiry: boundary / 1000 });
    expect(env.proposals[0]).not.toHaveProperty('duration');
    expect(layer.alarm).toBe(boundary);
    const id = env.buys[0].id;
    env.contractStatuses.set(id, { contract_id: id, status: 'won', profit: 1, sell_time: boundary });
    now = boundary;
    await layer.tick();
    expect(env.buys).toHaveLength(2);
    expect(env.proposals[1]).toMatchObject({ duration, duration_unit: unit });
    expect(env.proposals[1]).not.toHaveProperty('date_expiry');
    const nextExpiry = layer.alarm;
    expect(nextExpiry).toBeGreaterThan(now);
    const second = env.buys[1].id;
    env.contractStatuses.set(second, { contract_id: second, status: 'won', profit: 1, sell_time: nextExpiry });
    env.db.tables.premium_signal_lab_layers[0].premium_signal_lab_groups.stop_reason = 'trade_limit';
    now = nextExpiry;
    await layer.tick();
    expect(layer.state.stop_reason).toBe('trade_limit');
    expect(layer.alarm).toBeNull();
    expect(env.buys).toHaveLength(2);
    expect(env.buys.map(buy => buy.account)).toEqual(Array(2).fill(isVirtual ? 'VR123456' : 'CR123456'));
});

test('new Force Sync layer does not buy an unexpected expiry or a window below the minimum', async () => {
    const env = setup();
    const wrong = env.session('wrong-expiry', true, now);
    const wrongDue = Math.floor((now + 600_000) / 1000) * 1000;
    wrong.state.strategy_config = { ...config, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: wrongDue / 1000 };
    await wrong.command('arm');
    await wrong.tick();
    expect(env.buys).toHaveLength(0);
    expect(wrong.state.last_error).toBe('signal_force_waiting_boundary');
    expect(wrong.alarm).toBe(wrongDue);
    expect(wrong.state.strategy_config.signal_force_first_expiry).toBeNull();
    const short = env.session('short-expiry', true, now);
    short.state.strategy_config = { ...config, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: Math.floor((now + 200_000) / 1000) };
    await short.command('arm');
    await short.tick();
    expect(env.buys).toHaveLength(0);
    expect(env.proposals).toHaveLength(1);
    expect(short.state.last_error).toBe('signal_force_waiting_boundary');
    expect(short.state.strategy_config.signal_force_first_expiry).toBeNull();
});

test.each([true,false])('an expiry rejection defers one first entry, preserving the original account (%s)', async isVirtual => {
    now = 1796774400000 + 60_000;
    const env = setup();
    const due = now + 840_000;
    const origin = env.session('force-original', isVirtual, now);
    const other = env.session('different-account', !isVirtual, now);
    await other.command('arm');
    origin.state.duration_seconds = 900;
    origin.state.strategy_config = { ...config, duration: 15, unit: 'm', forceSync: true,
        signal_force_layer_v2: true, signal_force_first_expiry: due / 1000 };
    env.setQuoteError(input => input.date_expiry ? Object.assign(new Error('Date expiry rejected'),
        { derivCode: 'ContractBuyValidationError', derivField: 'date_expiry' }) : undefined);
    await origin.command('arm');
    await origin.tick();
    expect(env.buys).toHaveLength(0);
    expect(env.db.tables.trade_intents).toHaveLength(0);
    expect(origin.alarm).toBe(due);
    expect(origin.state.strategy_config.signal_force_first_expiry).toBeNull();
    await origin.tick(); // spare wake cannot enter early
    expect(env.proposals).toHaveLength(1);
    expect(origin.alarm).toBe(due);
    now = due;
    await origin.tick();
    expect(env.proposals[1]).toMatchObject({ duration: 15, duration_unit: 'm' });
    expect(env.proposals[1]).not.toHaveProperty('date_expiry');
    expect(env.buys.map(x => x.account)).toEqual([isVirtual ? 'VR123456' : 'CR123456']);
    expect(env.db.tables.trade_intents).toHaveLength(1);
});

test('a daily Force Sync quote accepts Deriv’s verified last second, then wakes at the candle boundary', async () => {
    now = 1796774400000 - 4 * 3600_000;
    const env = setup();
    env.matchFixedExpiry();
    const boundary = 1796774400000;
    const layer = env.session('force-daily-end-second', true, now);
    layer.state.duration_seconds = 86400;
    layer.state.strategy_config = { ...config, duration: 1, unit: 'd', forceSync: true,
        signal_force_layer_v2: true, signal_force_first_expiry: boundary / 1000 };
    env.setQuoteError(input => input.date_expiry === boundary / 1000 ? Object.assign(new Error('Invalid expiry time.'),
        { derivCode: 'ContractBuyValidationError', derivField: 'date_expiry' }) : undefined);
    await layer.command('arm');
    await layer.tick();
    expect(env.proposals.map(q => q.date_expiry)).toEqual([boundary / 1000, boundary / 1000 - 1]);
    expect(env.buys.map(x => x.account)).toEqual(['VR123456']);
    expect(layer.alarm).toBe(boundary);
    expect(Date.parse(env.db.tables.broker_contracts[0].expiry_time)).toBe(boundary - 1000);
    const id = env.buys[0].id;
    env.contractStatuses.set(id, { contract_id: id, status: 'won', profit: 1, sell_time: boundary - 1000 });
    now = boundary;
    await layer.tick();
    expect(env.proposals[2]).toMatchObject({ duration: 1, duration_unit: 'd' });
    expect(env.buys.map(x => x.account)).toEqual(['VR123456','VR123456']);
});

test('temporary connection throttling defers to the first boundary allowed by Deriv without switching accounts', async () => {
    now = 1796774400000 + 60_000;
    const env = setup();
    const layer = env.session('force-connection-throttle', true, now);
    const original = now + 840_000;
    const next = original + 900_000;
    layer.state.duration_seconds = 900;
    layer.state.strategy_config = { ...config, duration: 15, unit: 'm', forceSync: true,
        signal_force_layer_v2: true, signal_force_first_expiry: original / 1000 };
    env.setBalanceError(Object.assign(new Error('Temporary Deriv backoff'), {
        statusCode: 502, brokerRateLimited: true, retryAtMs: original + 5000,
    }));
    await layer.command('arm');
    await layer.tick();
    expect(env.proposals).toHaveLength(0);
    expect(env.buys).toHaveLength(0);
    expect(layer.alarm).toBe(next);
    expect(layer.state.last_error).toBe('signal_force_waiting_boundary');
    env.setBalanceError(undefined);
    now = next;
    await layer.tick();
    expect(env.proposals[0]).toMatchObject({ duration: 15, duration_unit: 'm' });
    expect(env.buys.map(b=>b.account)).toEqual(['VR123456']);
});

test('expired Deriv credentials are not treated as a temporary Force Sync connection problem', async () => {
    now = 1796774400000 + 60_000;
    const env = setup();
    const layer = env.session('force-link-auth-failure', true, now);
    layer.state.strategy_config = { ...config, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: (now + 840_000) / 1000 };
    env.setBalanceError(Object.assign(new Error('Relink required'), { statusCode: 401 }));
    await layer.command('arm');
    await layer.tick();
    expect(layer.state.stop_reason).toBe('rise_fall_relink');
    expect(layer.alarm).toBeNull();
    expect(env.buys).toHaveLength(0);
});

test('Force Sync never defers or buys again after a missing purchase acknowledgement', async () => {
    now = 1796774400000 + 60_000;
    const env = setup();
    env.matchFixedExpiry();
    env.setLostAck(true);
    const layer = env.session('force-lost-acknowledgement', true, now);
    layer.state.strategy_config = { ...config, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: (now + 840_000) / 1000 };
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(1);
    expect(env.db.tables.trade_intents).toHaveLength(1);
    now = layer.alarm;
    await layer.tick();
    expect(env.buys).toHaveLength(1);
    expect(env.proposals).toHaveLength(1);
    expect(layer.state.stop_reason).toBe('buy_outcome_unknown');
});

test('an unrelated quote rejection does not schedule another attempt', async () => {
    const env = setup();
    const layer = env.session('force-other-rejection', true, now);
    layer.state.strategy_config = { ...config, forceSync: true, signal_force_layer_v2: true,
        signal_force_first_expiry: Math.floor((now + 600_000) / 1000) };
    env.setQuoteError(Object.assign(new Error('Market closed'), { derivCode: 'MarketIsClosed' }));
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(0);
    expect(layer.alarm).toBeNull();
    expect(layer.state.stop_reason).toBe('rise_fall_quote_rejected');
});

test('Signal Lab never submits after missing the configured entry or reaching a shared stop', async () => {
    const env = setup();
    const due = now + 1000;
    const missed = env.session('missed', true, due);
    await missed.command('arm');
    now = due + 60001;
    await missed.tick();
    expect(env.buys).toHaveLength(0);
    expect(missed.state.stop_reason).toBe('rise_fall_start_expired');
    const fenced = env.session('fenced', true, now);
    env.db.tables.premium_signal_lab_layers.find(item => item.session_id === 'fenced').premium_signal_lab_groups.stop_reason = 'take_profit';
    await fenced.command('arm');
    await fenced.tick();
    expect(env.buys).toHaveLength(0);
    expect(fenced.state.stop_reason).toBe('take_profit');
});

test('Signal Lab cancels an unsubmitted claim if another layer reaches the shared stop', async () => {
    const env = setup();
    const layer = env.session('race-stop', true, now);
    const rpc = env.db.rpc;
    env.db.rpc = (name, args) => {
        if (name !== 'fn_claim_premium_signal_lab_purchase') return rpc(name, args);
        return rpc(name, args).then(result => {
            env.db.tables.premium_signal_lab_layers[0].premium_signal_lab_groups.stop_reason = 'take_profit';
            return result;
        });
    };
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(0);
    expect(env.db.tables.trade_intents[0].status).toBe('cancelled');
    expect(layer.state.stop_reason).toBe('take_profit');
});

test('a fresh permission denial cancels the claimed order without sending it to Deriv', async () => {
    const env = setup();
    const layer = env.session('permission-denied', true);
    const rpc = env.db.rpc;
    env.db.rpc = (name, args) => name === 'fn_premium_existing_bot_dispatch_allowed'
        ? Promise.resolve({ data: false }) : rpc(name, args);
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(0);
    expect(env.db.tables.trade_intents[0].status).toBe('cancelled');
});

test('an authorized member can recover exactly the saved layer after closing without another enrollment', async () => {
    const env = setup();
    const id = '00000000-0000-4000-8000-000000000001';
    const id2 = '00000000-0000-4000-8000-000000000002';
    const due = now + 300_000, closes = now + 60_000;
    const layer = env.session(id, true, due);
    const saved = env.db.tables.premium_signal_lab_layers[0];
    Object.assign(saved, { bot_sessions: layer.state, user_id: 'tester', armed_at: null });
    env.db.tables.deriv_connections[0].id = id2;
    layer.state.deriv_connection_id = id2;
    env.db.tables.premium_signal_lab_signals.push({
        id: id2, revision: 1, market_symbol: 'TEST', duration_value: 30, duration_unit: 'm',
        closes_at: new Date(closes).toISOString(),
    });
    const rpc = env.db.rpc.bind(env.db);
    let enrollments = 0, armCalls = 0, member = 'tester', catalogOffline = true;
    env.db.rpc = (name, args) => {
        if (name !== 'fn_enroll_premium_signal_lab') return rpc(name, args);
        enrollments++;
        expect(args).toMatchObject({ p_account_loginid: 'VR123456', p_duration_value: 300, p_duration_unit: 's' });
        saved.request_id = args.p_request_id;
        return now >= closes ? { error: { code: '55000' } } : { data: { id } };
    };
    const api = {
        exports: {}, TextDecoder, URL, Date: TestDate,
        Response: { json: (data, { status = 200 } = {}) => ({ data, status, ok: status < 400 }) },
        require: path => {
            if (path.endsWith('_prem.js')) return {
                consumeRateLimit: () => ({ allowed: true }), getUserFromRequest: async () => ({ id: member }), serviceClient: () => env.db,
            };
            if (path.endsWith('_signal_lab_schedule.js')) return require('../_premium_handlers/_signal_lab_schedule');
            if (path.endsWith('_signal_lab_market_catalog.js')) return {
                getSignalLabContracts: async (symbol, policy) => {
                    expect([symbol, policy]).toEqual(['TEST', { allowRecentVerifiedFallback: true }]);
                    if (catalogOffline) throw new Error('Temporary provider outage');
                    return { families: [{ contract_type: 'CALL',
                        duration_ranges: [{ duration_unit: 's', min: 300, max: 3600 }] }] };
                },
            };
            return { normalizeSignalLabSettings: () => ({}) };
        },
    };
    vm.runInNewContext(compile('worker/src/signal-lab-runs-api.ts'), api);
    const namespace = { idFromName: value => value, get: key => ({ fetch: async () => {
        expect(key).toBe(id);
        if (++armCalls === 1) throw new Error('unavailable before persisting alarm');
        return layer.command('arm');
    } }) };
    const post = body => api.exports.handleSignalLabRuns({
        url: 'https://test.invalid/premium/api/premium/signal-lab-runs', method: 'POST', headers: { get: () => null },
        body: { getReader: () => {
            let sent = false;
            return { read: async () => {
                if (sent) return { done: true };
                sent = true;
                return { value: new TextEncoder().encode(JSON.stringify(body)), done: false };
            }, releaseLock() {} };
        } },
    }, namespace);
    const envelope = { action: 'start', signal_id: id2, connection_id: id2, request_id: id2,
        revision: 1, direction: 'CALL', mode: 'synchronized', add_layer: false,
        account_loginid: 'VR123456', duration_value: 300, duration_unit: 's' };
    expect((await post({ ...envelope, force_sync_layer_timing: true, mode: 'force_sync' })).status).toBe(400);
    expect((await post({ ...envelope, force_sync_layer_timing: true, add_layer: true })).status).toBe(400);
    expect((await post({ ...envelope, account_loginid: 'CR123456' })).status).toBe(409);
    expect((await post({ ...envelope, duration_value: 299 })).status).toBe(400);
    expect(await post(envelope)).toMatchObject({ status: 503, data: { code: 'duration_verification_unavailable' } });
    expect([enrollments, armCalls, layer.alarm]).toEqual([0, 0, null]);
    catalogOffline = false;
    expect((await post({ ...envelope, duration_value: 4000 })).status).toBe(400);
    expect([enrollments, armCalls]).toEqual([0, 0]);
    expect((await post(envelope)).status).toBe(503);
    expect(layer.alarm).toBeNull();
    expect(saved.armed_at).toBeNull();
    now = closes + 1;
    layer.restart();
    member = 'another-member';
    expect((await post({ action: 'arm_saved', id })).status).toBe(404);
    member = 'tester';
    expect((await post({ action: 'arm_saved', id, connection_id: id2, account_loginid: 'CR123456' })).status).toBe(409);
    expect((await post({ action: 'arm_saved', id, connection_id: id2, account_loginid: 'VR123456' })).status).toBe(202);
    expect((await post({ action: 'arm_saved', id, connection_id: id2, account_loginid: 'VR123456' })).status).toBe(200);
    expect([enrollments, armCalls, layer.alarm]).toEqual([1, 2, due]);
    expect(saved.armed_at).toBeTruthy();
    expect(env.buys).toHaveLength(0);
    now = due;
    await layer.tick();
    await layer.tick();
    expect(env.buys).toHaveLength(1);
});


test('Gold worker pauses closed market without quote/claim then quotes only exact open Gold', async () => {
    const env = setup();
    const gold = env.session('gold', true);
    Object.assign(gold.state, { symbol: 'frxXAUUSD', duration_seconds: 300, strategy_config: { ...config, goldRiseFall: true, duration: 5, unit: 'm' } });
    env.setGoldOpen(false);
    await gold.command('arm');
    await gold.tick();
    expect(env.proposals).toHaveLength(0);
    expect(env.buys).toHaveLength(0);
    expect(env.db.tables.trade_intents).toHaveLength(0);
    expect(gold.alarm).toBe(now + 900_000);
    expect(gold.state.last_error).toBe('gold_market_closed');
    env.setGoldOpen(true);
    now = gold.alarm;
    await gold.tick();
    expect(env.proposals).toHaveLength(1);
    expect(env.proposals[0]).toMatchObject({ symbol: 'frxXAUUSD', contract_type: 'CALL',
        duration: 5, duration_unit: 'm', gold_rise_fall: true });
    expect(env.buys).toHaveLength(1);
});

test('Gold worker rejects cross-symbol, admin floor edits or missing/equals-only quote capability', async () => {
    const env = setup();
    const inputs = [
        { symbol: 'R_100', duration: 5, min: '300', catalog: [] },
        { symbol: 'frxXAUUSD', duration: 5, min: '600', catalog: [] },
        { symbol: 'frxXAUUSD', duration: 5, min: '300', catalog: [{ underlying_symbol: 'frxXAUUSD',
            contract_type: 'CALLE', contract_category: 'callput', expiry_type: 'intraday',
            min_contract_duration: '5m', max_contract_duration: '1d' }] },
    ];
    for (const [i, item] of inputs.entries()) {
        const layer = env.session('gold-fence-' + i, false);
        Object.assign(layer.state, { symbol: item.symbol, duration_seconds: item.duration * 60,
            strategy_config: { ...config, goldRiseFall: true, duration: item.duration, unit: 'm' } });
        env.setGoldMinimum(item.min);
        env.setGoldCatalog(item.catalog);
        await layer.command('arm');
        await layer.tick();
        expect(layer.state.stop_reason).toBe('gold_duration_not_eligible');
    }
    expect(env.proposals).toHaveLength(0);
    expect(env.buys).toHaveLength(0);
});


test('mid-cycle Gold 5-minute Force Sync falls back to one fresh full five-minute quote', async () => {
    const env = setup();
    const layer = env.session('gold-sync-five', true);
    now += 17_000;
    Object.assign(layer.state, { symbol: 'frxXAUUSD', created_at: new Date(now).toISOString(), duration_seconds: 300,
        strategy_config: { ...config, goldRiseFall: true, duration: 5, unit: 'm', forceSync: true } });
    env.setQuoteError(input => input.force_sync_period_seconds
        ? Object.assign(new Error('Too little time remains'), { derivCode: 'ForceSyncExpiryPassed', syncWindowTooShort: true })
        : undefined);
    await layer.command('arm');
    await layer.tick();
    expect(env.proposals).toHaveLength(2);
    expect(env.proposals[0]).toMatchObject({ force_sync_period_seconds: 300, gold_rise_fall: true });
    expect(env.proposals[1]).toMatchObject({ duration: 5, duration_unit: 'm', gold_rise_fall: true });
    expect(env.proposals[1]).not.toHaveProperty('force_sync_period_seconds');
    expect(env.buys).toHaveLength(1);
});

test.each([
    ['Rise/Fall', false],
    ['Signal Lab', true],
])('%s cancels an unsent purchase when expiry passes at the wire boundary', async (_label, signalLab) => {
    const env = setup();
    const layer = env.session('expiring-at-send', true, signalLab ? now : undefined);
    env.db.tables.subscriptions[0].expires_at = new Date(now + 1).toISOString();
    env.setAfterAuthorization(() => { now += 1; });
    await layer.command('arm');
    await layer.tick();
    assert.equal(env.buys.length, 0);
    assert.equal(layer.state.status, 'stopped');
    assert.equal(layer.state.stop_reason, 'subscription_inactive');
    assert.equal(env.db.tables.trade_intents[0].status, 'cancelled');
});

test('Rise/Fall settles an existing order after expiry without placing its next order', async () => {
    const env = setup();
    const layer = env.session('expires-while-open', true);
    await layer.command('arm');
    await layer.tick();
    assert.equal(env.buys.length, 1);
    env.db.tables.subscriptions[0].expires_at = new Date(now + 10).toISOString();
    now += 1800000;
    env.contractStatuses.set(env.buys[0].id, { contract_id: env.buys[0].id, status: 'lost', profit: -5 });
    await layer.tick();
    assert.equal(layer.state.trade_count, 1);
    assert.equal(env.db.tables.trade_settlements.length, 1);
    assert.equal(env.buys.length, 1);
    assert.equal(layer.state.stop_reason, 'subscription_inactive');
    assert.equal(env.db.tables.trade_intents.at(-1).status, 'cancelled');
});

test.each(['premium_global_new_buys_enabled', 'premium_autonomous_enabled'])(
    'fresh %s OFF setting cancels an unsent purchase after claim',
    async key => {
        const env = setup();
        const layer = env.session('admin-paused-at-submit', true);
        const rpc = env.db.rpc;
        env.db.rpc = (name, args) => {
            if (name !== 'fn_claim_premium_rise_fall_purchase') return rpc(name, args);
            return rpc(name, args).then(result => {
                env.db.tables.app_settings = env.db.tables.app_settings.filter(setting => setting.key !== key);
                env.db.tables.app_settings.push({ key, value: 'false' });
                return result;
            });
        };
        await layer.command('arm');
        await layer.tick();
        assert.equal(env.buys.length, 0);
        assert.equal(env.db.tables.trade_intents[0].status, 'cancelled');
        assert.equal(layer.state.stop_reason, 'purchase_control_or_limit');
    }
);

test('an unavailable wire fence stops cleanly without unknown outcome or recurring buys', async () => {
    const env = setup();
    const layer = env.session('authorization-unavailable', true);
    const rpc = env.db.rpc;
    env.db.rpc = (name, args) => name === 'fn_premium_purchase_authorization_linked'
        ? { abortSignal: async () => ({ error: new Error('temporary RPC failure') }) } : rpc(name, args);
    await layer.command('arm');
    await layer.tick();
    assert.equal(layer.state.status, 'stopped');
    assert.equal(layer.state.stop_reason, 'purchase_authorization_unavailable');
    assert.equal(layer.alarm, null);
    assert.equal(env.db.tables.trade_intents[0].status, 'cancelled');
    layer.restart();
    await layer.tick();
    assert.equal(env.buys.length, 0);
    assert.equal(env.db.tables.trade_intents.length, 1);
});

test('scheduled daily Start persists its exact alarm, buys only once at the boundary and waits for settlement', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        now = due - 4 * 3600000;
        const env = setup();
        const layer = env.session('daily-scheduled', true);
        layer.state.duration_seconds = 86400;
        layer.state.strategy_config = { ...config, duration: 1, unit: 'd', forceSync: false, scheduledEntryV1: true };
        layer.state.scheduled_entry = new Date(due).toISOString();
        await layer.command('arm');
        assert.equal(layer.alarm, due);
        layer.restart();
        await layer.command('arm');
        assert.equal(layer.alarm, due);
        now = due - 1;
        await layer.tick(); // Even an unexpected early wake cannot request a quote.
        assert.equal(layer.alarm, due);
        assert.equal(env.proposals.length, 0);
        assert.equal(env.buys.length, 0);

        now = due;
        await layer.tick();
        assert.equal(env.buys.length, 1);
        assert.equal(env.proposals[0].duration, 1);
        assert.equal(env.proposals[0].duration_unit, 'd');
        assert.equal(env.proposals[0].force_sync_period_seconds, undefined);
        assert.equal(layer.alarm, due + 1800000); // broker fixture's actual expiry
        await layer.tick(); // A duplicate wake cannot buy again while open.
        assert.equal(env.buys.length, 1);
        const first = env.buys[0].id;
        now = due + 1800000;
        env.contractStatuses.set(first, { contract_id: first, status: 'lost', profit: -5 });
        await layer.tick();
        assert.equal(layer.state.trade_count, 1);
        assert.equal(env.buys.length, 2); // existing settlement/limit path decides the next entry
        assert.equal(env.buys[1].stake, 10);
    } finally {
        now = previous;
    }
});

test('scheduled Start safely expires at the cutoff, for a five-minute trade, including a late dispatch after authorization', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        const make = () => {
            const env = setup();
            const layer = env.session('five-minute-deadline', true);
            layer.state.scheduled_entry = new Date(due).toISOString();
            layer.state.duration_seconds = 300;
            layer.state.strategy_config = { ...config, duration: 5, forceSync: false, scheduledEntryV1: true };
            return { env, layer };
        };

        now = due + 60000;
        const missed = make();
        await missed.layer.command('arm');
        await missed.layer.tick();
        assert.equal(missed.env.proposals.length, 0);
        assert.equal(missed.layer.state.stop_reason, 'rise_fall_scheduled_entry_expired');

        now = due + 59000;
        const late = make();
        late.env.setAfterAuthorization(() => { now = due + 60000; });
        await late.layer.command('arm');
        await late.layer.tick();
        assert.equal(late.env.buys.length, 0);
        assert.equal(late.env.db.tables.trade_intents[0].status, 'cancelled');
        assert.equal(late.layer.state.stop_reason, 'rise_fall_scheduled_entry_expired');
    } finally {
        now = previous;
    }
});

test('a missed 15-minute scheduled entry aligns to the same candle close after 60 seconds', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        now = due + 59000;
        const env = setup();
        const layer = env.session('scheduled-fallback', true);
        layer.state.duration_seconds = 900;
        layer.state.scheduled_entry = new Date(due).toISOString();
        layer.state.strategy_config = { ...config, duration: 15, forceSync: false, scheduledEntryV1: true };
        env.setAfterAuthorization(() => { now = due + 60000; });
        await layer.command('arm');
        await layer.tick(); // Window closed before the first proposal could go on the wire.
        assert.equal(env.buys.length, 0);
        assert.equal(env.db.tables.trade_intents[0].status, 'cancelled');
        assert.equal(layer.alarm, due + 60000);
        env.setAfterAuthorization(undefined);
        layer.restart();
        await layer.tick();
        assert.equal(env.buys.length, 1);
        assert.equal(env.proposals[1].date_expiry, (due + 900000) / 1000);
        assert.equal(env.proposals[1].duration, undefined);
        assert.equal(layer.state.strategy_config.forceSync, false);
        await layer.tick();
        assert.equal(env.buys.length, 1);
    } finally {
        now = previous;
    }
});

test('scheduled fallback never resubmits an unknown purchase or enters a stale candle', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        const make = id => {
            const env = setup();
            const layer = env.session(id, true);
            layer.state.duration_seconds = 900;
            layer.state.scheduled_entry = new Date(due).toISOString();
            layer.state.strategy_config = { ...config, duration: 15, forceSync: false, scheduledEntryV1: true };
            return { env, layer };
        };
        now = due + 59000;
        const { env, layer } = make('unknown-scheduled');
        env.setLostAck(true);
        await layer.command('arm');
        await layer.tick();
        assert.equal(env.buys.length, 1);
        now = due + 90000;
        layer.restart();
        await layer.tick();
        assert.equal(env.buys.length, 1);
        assert.equal(layer.state.stop_reason, 'buy_outcome_unknown');

        now = due + 900000;
        const stale = make('stale-scheduled');
        await stale.layer.command('arm');
        await stale.layer.tick();
        assert.equal(stale.env.proposals.length, 0);
        assert.equal(stale.layer.state.stop_reason, 'rise_fall_scheduled_entry_expired');
    } finally {
        now = previous;
    }
});

test('transient failure near the cutoff re-arms at exactly 60 seconds for an eligible scheduled layer', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        now = due + 59000;
        const env = setup();
        const layer = env.session('retry-scheduled-fallback', true);
        layer.state.scheduled_entry = new Date(due).toISOString();
        layer.state.strategy_config = { ...config, forceSync: false, scheduledEntryV1: true };
        env.setBalanceError(new Error('temporary connection failure'));
        await layer.command('arm');
        await layer.tick();
        assert.equal(layer.alarm, due + 60000);
        assert.equal(env.buys.length, 0);
        now = layer.alarm;
        env.setBalanceError(undefined);
        await layer.tick();
        assert.equal(env.proposals[0].date_expiry, (due + 1800000) / 1000);
        assert.equal(env.buys.length, 1);
    } finally {
        now = previous;
    }
});

test('scheduled first entry fails closed if the database did not save its boundary', async () => {
    const env = setup();
    const layer = env.session('missing-due', true);
    layer.state.strategy_config = { ...config, forceSync: false, scheduledEntryV1: true };
    await layer.command('arm');
    await layer.tick();
    assert.equal(env.proposals.length, 0);
    assert.equal(env.buys.length, 0);
    assert.equal(layer.state.stop_reason, 'rise_fall_scheduled_entry_missing');
});

test('a temporary connection failure retries only after the daily boundary', async () => {
    const previous = now;
    try {
        const due = Date.parse('2026-12-08T00:00:00Z');
        now = due - 10000;
        const env = setup();
        const layer = env.session('daily-retry', true);
        layer.state.strategy_config = { ...config, forceSync: false, scheduledEntryV1: true };
        layer.state.scheduled_entry = new Date(due).toISOString();
        env.setBalanceError(new Error('Connection temporarily unavailable'));
        await layer.command('arm');
        await layer.tick();
        assert.equal(layer.alarm, due);
        assert.equal(layer.state.last_error, undefined);
        now = due;
        await layer.tick();
        assert.equal(layer.state.last_error, 'rise_fall_connection');
        assert.equal(layer.alarm, due + 3000);
        assert.equal(env.buys.length, 0);
        now = layer.alarm;
        env.setBalanceError(undefined);
        await layer.tick();
        assert.equal(env.buys.length, 1);
        assert.equal(layer.state.last_error, null);
    } finally {
        now = previous;
    }
});

test.each([['15-minute Rise/Fall', 'TEST', 15], ['5-minute Gold', 'frxXAUUSD', 5]])(
    'new %s Force Sync buys only a confirmed exact expiry and sleeps until settlement', async (_, symbol, minutes) => {
        const env = setup();
        const layer = env.session('new-exact', true);
        const duration = minutes * 60;
        const period = duration * 1000;
        now = Math.ceil(now / period) * period + 17_000;
        const boundary = now - (now % period) + period;
        Object.assign(layer.state, { symbol, created_at: new Date(now).toISOString(), duration_seconds: duration, max_trades: 1,
            strategy_config: { ...config, ...(minutes === 5 ? { goldRiseFall: true } : {}), duration: minutes,
                unit: 'm', exactForceSyncV2: true, forceSync: true, tradeLimit: 1 } });
        await layer.command('arm');
        await layer.tick();
        expect(env.buys).toHaveLength(1);
        expect(env.buys[0].account).toBe('VR123456');
        expect(env.proposals[0]).toMatchObject({ force_sync_period_seconds: duration, force_sync_exact: true });
        expect(layer.alarm).toBe(boundary);
        env.contractStatuses.set(env.buys[0].id, { contract_id: env.buys[0].id, status: 'won', profit: 1 });
        now = boundary;
        await layer.tick();
        expect(env.buys).toHaveLength(1);
        expect(layer.state.status).toBe('stopped');
        expect(layer.alarm).toBeNull();
    }
);

test('new Gold Force Sync defers once rather than buying an unaligned full-duration substitute', async () => {
    const env = setup();
    const layer = env.session('new-gold-exact-defer', false);
    const period = 300000;
    now = Math.ceil(now / period) * period + 17_000;
    const boundary = now - (now % period) + period;
    Object.assign(layer.state, { symbol: 'frxXAUUSD', created_at: new Date(now).toISOString(), duration_seconds: 300,
        strategy_config: { ...config, goldRiseFall: true, duration: 5, unit: 'm', exactForceSyncV2: true, forceSync: true } });
    env.setQuoteError(() => Object.assign(new Error('Deriv refused this remainder'),
        { derivCode: 'ContractBuyValidationError', derivField: 'duration' }));
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(0);
    expect(env.proposals).toHaveLength(1);
    expect(layer.alarm).toBe(boundary);
    expect(layer.state.scheduled_entry).toBe(new Date(boundary).toISOString());
    env.setQuoteError(undefined);
    now = boundary;
    layer.restart();
    await layer.tick();
    expect(env.proposals[1]).toMatchObject({ force_sync_exact: true, force_sync_start_ms: boundary });
    expect(env.buys[0].account).toBe('CR123456');
    expect(layer.alarm).toBe(boundary + period);
});

test('new Gold Force Sync uses the full selected duration after a confirmed settlement', async () => {
    const env = setup();
    const layer = env.session('new-gold-exact-next', true);
    const period = 300000;
    now = Math.ceil(now / period) * period;
    Object.assign(layer.state, { symbol: 'frxXAUUSD', created_at: new Date(now).toISOString(), duration_seconds: 300,
        strategy_config: { ...config, goldRiseFall: true, duration: 5, unit: 'm', exactForceSyncV2: true, forceSync: true } });
    await layer.command('arm');
    await layer.tick();
    expect(env.buys).toHaveLength(1);
    const next = layer.alarm;
    env.contractStatuses.set(env.buys[0].id, { contract_id: env.buys[0].id, status: 'lost', profit: -1 });
    now = next + 1700;
    await layer.tick();
    expect(env.proposals[1]).toMatchObject({ duration: 5, duration_unit: 'm', gold_rise_fall: true });
    expect(env.proposals[1]).not.toHaveProperty('force_sync_exact');
    expect(env.buys).toHaveLength(2);
});

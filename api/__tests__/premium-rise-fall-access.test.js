const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const assert = require('node:assert/strict');

const settings = {
    baseStake: 0.35, stakeMode: 'fixed', percentageStake: 10, takeProfit: 0, stopLoss: 0,
    mmType: 'none', mmParam: 2, stakeList: '', cwrRecoveryMode: 'none', cwrRecoveryMultiplier: 2,
    activationTrigger: 'loss', activationCount: 1, resetStakeEnabled: false, resetStakeTrigger: 'win',
    resetStakeCount: 1, resetStakeProfitMode: 'base_stake', resetStakeProfitThreshold: 1,
};
const api = ts.transpileModule(fs.readFileSync('worker/src/rise-fall-api.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function setup(membership, accounts, scheduledEntry = null, scheduledMinimum = '900') {
    const requests = [];
    const armed = [];
    const supabase = {
        from(table) {
            if (table === 'app_settings') {
                const q = { select: () => q, eq: () => q,
                    maybeSingle: async () => ({ data: { value: scheduledMinimum } }) };
                return q;
            }
            assert.equal(table, 'deriv_connections');
            const filters = new Map();
            const query = {
                select: () => query,
                eq: (key, value) => { filters.set(key, value); return query; },
                is: (key, value) => query.eq(key, value),
                maybeSingle: async () => ({
                    data: accounts.find(account => [...filters].every(([key, value]) => account[key] === value)),
                }),
            };
            return query;
        },
        async rpc(name, args) {
            if (name === 'fn_is_trading_enabled') return { data: membership === 'active' };
            assert.equal(name, 'fn_start_premium_rise_fall');
            if (membership !== 'active') return { error: { code: '42501' } };
            requests.push(args);
            return { data: { id: args.p_request_id, scheduled_entry: scheduledEntry } };
        },
    };
    const context = {
        exports: {}, URL,
        Response: { json: (body, { status }) => ({ body, status }) },
        require(path) {
            if (path.endsWith('_autonomous_duration.js')) return require('../_premium_handlers/_autonomous_duration');
            if (!path.endsWith('_prem.js')) return { readRiseFallPurchaseControl() {} };
            return {
                getUserFromRequest: async auth => auth.headers.authorization === 'Bearer member'
                    ? { id: 'member', premiumMembershipStatus: membership } : null,
                serviceClient: () => supabase,
                consumeRateLimit: () => ({ allowed: true }),
            };
        },
    };
    vm.runInNewContext(api, context);
    const namespace = {
        idFromName: id => id,
        get: id => ({ fetch: async (_, init) => {
            assert.equal(JSON.parse(init.body).action, 'arm');
            armed.push(id);
            return { ok: true };
        } }),
    };
    const start = (input, token = 'member') => context.exports.handleRiseFall(
        {
            url: 'https://dsmarttraders.com/premium/api/premium/rise-fall',
            method: 'POST',
            headers: new Map([['Authorization', 'Bearer ' + token]]),
            text: async () => JSON.stringify({ action: 'start', symbol: '1HZ10V', contract_type: 'CALL',
                duration: 30, unit: 'm', force_sync: true, ...input }),
        }, namespace
    );
    return { start, requests, armed };
}

function connection(loginid, isVirtual, user = 'member') {
    return { id: loginid, user_id: user, loginid, is_virtual: isVirtual, status: 'active', revoked_at: null };
}

function input(index, account, tradeLimit) {
    return {
        request_id: '00000000-0000-4000-8000-' + String(index).padStart(12, '0'),
        loginid: account.loginid, is_virtual: account.is_virtual, settings: { ...settings, tradeLimit },
    };
}

test('approved members can start independent layers on their selected accounts without a rollout cap', async () => {
    const accounts = [connection('CR123456', false), connection('VR123456', true)];
    const fixture = setup('active', accounts);
    const orders = [0, 5, 0, 5].map((tradeLimit, index) => input(index, accounts[index % 2], tradeLimit));
    for (const order of orders) assert.equal((await fixture.start(order)).status, 202);
    assert.deepEqual(fixture.armed, orders.map(order => order.request_id));
    assert.deepEqual(fixture.requests.map(order => order.p_max_trades), [0, 5, 0, 5]);
    assert.ok(fixture.requests.every(order => order.p_strategy_config.forceSync && !order.p_strategy_config.scheduledEntryV1));
});

test('Start still requires authentication, subscription approval, and a connection owned by the member', async () => {
    const owned = connection('CR123456', false);
    const other = connection('CR654321', false, 'other');
    const active = setup('active', [owned, other]);
    const pending = setup('pending', [owned]);
    const banned = setup('banned', [owned]);
    assert.equal((await active.start(input(1, owned, 0), 'unauthenticated')).status, 401);
    assert.equal((await pending.start(input(2, owned, 0))).status, 403);
    assert.equal((await banned.start(input(3, owned, 0))).status, 403);
    assert.equal((await active.start(input(4, other, 0))).status, 409);
    assert.deepEqual([...active.armed, ...pending.armed, ...banned.armed], []);
});

test('Force Sync off arms only a persisted schedule and returns its entry time', async () => {
    const owned = connection('CR123456', false);
    const start = { ...input(5, owned, 0), duration: 1, unit: 'd', force_sync: false };
    const due = '2026-12-08T00:00:00.000Z';
    const scheduled = setup('active', [owned], due);
    const response = await scheduled.start(start);
    assert.equal(response.status, 202);
    assert.equal(response.body.scheduled_entry, due);
    assert.equal(scheduled.requests[0].p_strategy_config.scheduledEntryV1, true);
    assert.deepEqual(scheduled.armed, [start.request_id]);

    const noSchedule = setup('active', [owned]);
    const rejected = await noSchedule.start(start);
    assert.equal(rejected.status, 503);
    assert.deepEqual(noSchedule.armed, []);
    assert.equal((await scheduled.start({ ...start, duration: 5, unit: 'm' })).status, 400);
});

test('scheduled and Force Sync Rise/Fall both use the configured admin minimum', async () => {
    const owned = connection('CR123456', false);
    const due = '2026-12-08T00:00:00.000Z';
    const fixture = setup('active', [owned], due, '300');
    const order = (n, duration, force_sync = false) => ({ ...input(n, owned, 0), duration, force_sync });
    assert.equal((await fixture.start(order(20, 4))).status, 400);
    assert.equal((await fixture.start(order(21, 5))).status, 202);
    assert.equal((await fixture.start(order(22, 15))).status, 202);
    assert.equal((await fixture.start(order(23, 15, true))).status, 202);
    assert.equal((await fixture.start(order(27, 4, true))).status, 400);
    assert.equal(fixture.requests[2].p_strategy_config.exactForceSyncV2, true);
    assert.deepEqual(fixture.requests.map(order => order.p_duration_seconds), [300, 900, 900]);
    const regular = setup('active', [owned], due, '900');
    assert.equal((await regular.start(order(25, 14, true))).status, 400);
    assert.equal((await regular.start(order(26, 15, true))).status, 202);
    assert.equal((await setup('active', [owned], due, '600').start(order(24, 5))).status, 400);
});

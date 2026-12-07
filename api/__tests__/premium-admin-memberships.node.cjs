const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const adminSource = fs.readFileSync(path.join(__dirname, '../_premium_handlers/admin.js'), 'utf8');
const renewalSql = fs.readFileSync(path.join(__dirname,
    '../../supabase/migrations/premium/20261207102000_paid_membership_renewal.sql'), 'utf8');
const userId = '11111111-1111-1111-1111-111111111111';
const paymentId = '22222222-2222-2222-2222-222222222222';
const planId = '33333333-3333-3333-3333-333333333333';
const renewArgs = { user_id: userId, claim_id: paymentId, plan_id: planId };

function loadHandler({ session = true, rpc, from } = {}) {
    const rateLimits = [];
    const module = { exports: {} };
    vm.runInNewContext(adminSource, {
        module,
        require: name => {
            if (name === 'node:crypto') return require(name);
            if (name !== './_prem') return {};
            return {
                prepareCors: () => {},
                getBearerToken: () => 'unit-session-token',
                isAdminSession: async () => session,
                readJsonBody: async req => req.body,
                sendJson: (res, status, data) => Object.assign(res, { status, data }),
                consumeRateLimit: (_req, key, max) => { rateLimits.push([key, max]); return { allowed: true }; },
                serviceClient: () => ({ rpc, from }),
            };
        },
    }, { filename: 'premium-admin-test.js' });
    return {
        rateLimits,
        invoke: async (action, args) => {
            const result = {};
            await module.exports({ method: 'POST', body: { action, args } }, result);
            return result;
        },
    };
}

test('renewal needs admin credentials and three valid IDs before calling SQL', async () => {
    const unexpected = () => assert.fail('Database access was not expected');
    const unauthorized = loadHandler({ session: false, rpc: unexpected });
    assert.equal((await unauthorized.invoke('renew_membership', renewArgs)).status, 401);
    const missing = loadHandler({ rpc: unexpected });
    assert.equal((await missing.invoke('renew_membership', { ...renewArgs, claim_id: '' })).status, 400);
    assert.equal(missing.rateLimits[0][1], 30);
});

test('renewal forwards the exact client, reviewed claim and paid plan; no code or approval call', async () => {
    const calls = [];
    const handler = loadHandler({ rpc: async (name, args) => {
        calls.push([name, { ...args }]); return { data: { success: true, plan: '3 Months' } };
    } });
    assert.equal((await handler.invoke('renew_membership', renewArgs)).status, 200);
    assert.deepEqual(calls, [['fn_premium_renew_paid_membership', {
        p_user_id: userId, p_claim_id: paymentId, p_plan_id: planId,
    }]]);
});

test('renewal and expired legacy extension soft failures become rejected requests', async () => {
    const handler = loadHandler({ rpc: async () => ({ data: {
        success: false, error: 'Select a verified payment claim.', status: 409,
    } }) });
    assert.equal((await handler.invoke('renew_membership', renewArgs)).status, 409);
    assert.equal((await handler.invoke('extend_subscription', { subscription_id: userId })).status, 409);
});

test('initial applicant approval cannot be used to bypass renewal for an approved or removed profile', async () => {
    for (const [status, expected] of [['approved', 409], ['removed', 404], ['banned', 403], ['pending_approval', 200]]) {
        const profile = { select: () => profile, eq: () => profile, maybeSingle: async () => ({ data: { status } }) };
        let rpcCalls = 0;
        const handler = loadHandler({
            from: table => { assert.equal(table, 'profiles'); return profile; },
            rpc: async name => { rpcCalls += 1; assert.equal(name, 'fn_approve_user'); return { data: { success: true } }; },
        });
        assert.equal((await handler.invoke('approve_user', { user_id: userId })).status, expected);
        assert.equal(rpcCalls, expected === 200 ? 1 : 0);
    }
});

test('client list always hides removed rows and has stable order for selected sorting', async () => {
    const calls = [];
    const box = { then: resolve => Promise.resolve({ data: [], count: 0 }).then(resolve) };
    for (const key of ['select', 'order', 'range', 'neq', 'eq', 'ilike']) box[key] = (...args) => {
        calls.push([key, ...args]); return box;
    };
    const handler = loadHandler({ from: table => { assert.equal(table, 'profiles'); return box; } });
    assert.equal((await handler.invoke('clients', { sort: 'email', status: 'removed' })).status, 200);
    assert.deepEqual(calls.filter(([name]) => name === 'order').map(([, column, args]) => [column, args.ascending]),
        [['email', true], ['id', true]]);
    assert.deepEqual(calls.find(([name]) => name === 'neq'), ['neq', 'status', 'removed']);
});

test('SQL defines a service-only, transactional fresh-term grant and blocks expired manual extension', () => {
    assert.match(renewalSql, /FROM public\.profiles WHERE id = p_user_id FOR UPDATE/);
    assert.match(renewalSql, /WHERE id = p_claim_id AND user_id = p_user_id FOR UPDATE/);
    assert.match(renewalSql, /v_claim\.status <> 'verified'/);
    assert.match(renewalSql, /request_id = v_request_id/);
    assert.match(renewalSql, /'active', 'renewal', 'admin'/);
    assert.match(renewalSql, /REVOKE ALL ON FUNCTION public\.fn_premium_renew_paid_membership\(uuid, uuid, uuid\) FROM PUBLIC, anon, authenticated/);
    assert.match(renewalSql, /v_sub\.expires_at <= now\(\)/);
});

test('bulk review validates unique bounded IDs and refuses unauthorized calls before writes', async () => {
    const denied = loadHandler({ session: false, rpc: () => assert.fail('unexpected write') });
    const args = { ids: [userId, paymentId], decision: 'approved', reason: 'Reviewed individually' };
    assert.equal((await denied.invoke('member_change_review_bulk', args)).status, 401);
    const handler = loadHandler({ rpc: () => assert.fail('unexpected write') });
    for (const ids of [[], [userId, userId], [1], Array.from({ length: 26 }, (_, n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`)]) {
        assert.equal((await handler.invoke('member_change_review_bulk', { ...args, ids })).status, 400);
    }
    assert.equal((await handler.invoke('member_change_review_bulk', { ...args, reason: ' ' })).status, 400);
});

test('bulk reviews use the same guarded audited RPC per item and report partial outcomes', async () => {
    const calls = [];
    const fixture = { select: () => fixture, eq: () => fixture, is: () => fixture, gt: () => fixture,
        maybeSingle: async () => ({ data: { username: 'fixture-admin' } }) };
    const handler = loadHandler({
        from: table => { assert.equal(table, 'admin_sessions'); return fixture; },
        rpc: async (name, args) => {
            assert.equal(name, 'fn_premium_review_member_change');
            assert.equal(args.p_actor_id, 'fixture-admin');
            assert.equal(args.p_reason, 'Verified request');
            assert.equal(args.p_decision, 'rejected');
            calls.push(args.p_request_id);
            return args.p_request_id === userId ? { data: true } :
                args.p_request_id === paymentId ? { data: false } : { error: new Error('temporary') };
        },
    });
    const result = await handler.invoke('member_change_review_bulk', {
        ids: [userId, paymentId, planId], decision: 'rejected', reason: ' Verified request ',
    });
    assert.equal(result.status, 200);
    assert.deepEqual(calls, [userId, paymentId, planId]);
    assert.deepEqual(Array.from(result.data.results, row => row.outcome), ['updated', 'no_longer_eligible', 'failed']);
});

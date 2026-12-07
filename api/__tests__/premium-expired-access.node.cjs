const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(require.resolve('../_premium_handlers/me'), 'utf8');
const now = Date.now();
const term = (status, from, to) => ({
    status,
    starts_at: new Date(now + from).toISOString(),
    expires_at: new Date(now + to).toISOString(),
});

async function getMe({ status = 'approved', confirmed = true, revoked = false, subscriptions, dbError = false, active = false }) {
    const mod = { exports: null };
    const query = result => ({
        select() { return this; },
        update() { return this; },
        eq() { return this; },
        order() { return this; },
        limit() { return this; },
        maybeSingle() { return this; },
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
    });
    const deps = {
        consumeRateLimit: () => ({ allowed: true }),
        getProfile: async () => ({ id: 'user', email: 'member@example.test', status }),
        getUserFromRequest: async () => ({ id: 'user', premiumMembershipStatus: status, email_confirmed_at: confirmed ? 'yes' : null }),
        prepareCors() {},
        sendJson: (_, code, data) => ({ code, data }),
        serviceClient: () => ({
            from: name => query({
                data: name === 'subscriptions' ? subscriptions :
                    name === 'premium_client_access_controls' ? { access_revoked_at: revoked ? 'yes' : null } : null,
                error: name === 'subscriptions' && dbError ? new Error('offline') : null,
            }),
            rpc: async () => ({ data: active, error: null }),
        }),
    };
    runInNewContext(source, { module: mod, URL, require: name => {
        if (name === 'node:crypto') return require(name);
        if (name === "./_deriv_identity") return {};
        if (name === "./_member_avatar") return { validMemberAvatar: () => false };
        assert.equal(name, './_prem');
        return deps;
    } });
    return mod.exports({ method: 'GET', url: '/me' }, { setHeader() {} });
}

test('approved confirmed past entitlement receives a presentation-only flag', async () => {
    for (const status of ['active', 'expired']) {
        const r = await getMe({ subscriptions: [term(status, -80000, -10000)] });
        assert.equal(r.code, 200);
        assert.equal(r.data.membership_expired, true);
        assert.equal(r.data.access, 'restricted');
        assert.equal(r.data.trading.enabled, false);
    }
});

test('new, future, revoked, unapproved, unverified or unverifiable entitlement does not get the flag', async () => {
    const elapsed = [term('expired', -80000, -10000)];
    const cases = [
        { subscriptions: [] },
        { subscriptions: [term('active', 10000, 80000)] },
        { subscriptions: [term('revoked', -80000, -10000)] },
        { subscriptions: elapsed, revoked: true },
        { subscriptions: elapsed, status: 'removed' },
        { subscriptions: elapsed, confirmed: false },
        { subscriptions: elapsed, dbError: true },
        { subscriptions: elapsed, active: true },
    ];
    for (const input of cases) assert.equal((await getMe(input)).data.membership_expired, false);
});

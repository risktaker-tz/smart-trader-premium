const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
const { runInNewContext } = require('node:vm');

const load = (path, context) => {
    const module = { exports: {} };
    runInNewContext(readFileSync(require.resolve(path), 'utf8'), { module, process, URL, URLSearchParams, AbortSignal, ...context });
    return module.exports;
};
const brokerToken = 'synthetic-valid-bearer';
const authorizationCode = 'synthetic-oauth-code';
const real = 'CR100001', demo = 'VRTC100001';
const brokerAccounts = { data: [{ account_id: real, currency: 'USD' }, { account_id: demo }] };

function callback({ member = true, entitled = true, accountPayload = brokerAccounts, brokerStatus = 200, decision, relink, proved = true } = {}) {
    const calls = [];
    const result = (status, payload) => ({ ok: status === 200, status, json: async () => payload });
    const broker = load('../_premium_handlers/_deriv_identity', {
        require,
        fetch: async (url, options) => {
            assert.equal(url, 'https://api.derivws.com/trading/v1/options/accounts');
            assert.equal(options.headers.Authorization, 'Bearer ' + brokerToken);
            calls.push('list-accounts');
            return result(brokerStatus, accountPayload);
        },
    });
    const handler = load('../deriv-token', {
        require: name => {
            if (name === 'node:crypto') return require(name);
            if (name === './_premium_handlers/_deriv_identity') return broker;
            if (name === './_security') return {
                isOriginAllowed: () => true, consumeRateLimit: () => ({ allowed: true }),
                sendJson: (res, code, data) => Object.assign(res, { code, data }),
                readJsonBody: async () => ({
                    code: authorizationCode, code_verifier: 's'.repeat(43),
                    redirect_uri: 'https://dsmarttraders.com/premium/callback',
                    client_id: '3558zVCzEQFe4ptsXiUHR',
                    ...(relink ? { member_relink: true, change_state: relink } : {}),
                }),
            };
            assert.equal(name, './_premium_handlers/_prem');
            return {
                getUserFromRequest: async () => member ? { id: 'member', premiumMembershipStatus: 'approved', email_confirmed_at: 'yes' } : null,
                serviceClient: () => ({
                    from: () => ({ select() { return this }, eq() { return this }, async maybeSingle() { return { data: null }; } }),
                    rpc: async (name, args) => {
                        if (name === 'fn_has_active_subscription') return { data: entitled };
                        if (name === 'fn_premium_prove_deriv_change') {
                            assert.equal(args.p_user_id, 'member');
                            assert.equal(args.p_state_digest, createHash('sha256').update(relink).digest('hex'));
                            assert.equal(args.p_verifier_digest, createHash('sha256').update('s'.repeat(43)).digest('hex'));
                            assert.equal(JSON.stringify(args.p_ids), JSON.stringify([real, demo]));
                            calls.push('record-relink-proof');
                            return { data: proved };
                        }
                        assert.equal(name, 'fn_premium_check_deriv_identity');
                        assert.equal(args.p_user_id, 'member');
                        assert.equal(args.p_attempt_digest, createHash('sha256').update(authorizationCode).digest('hex'));
                        assert.equal(JSON.stringify(args.p_account_ids), JSON.stringify([real, demo]));
                        calls.push('check-identity');
                        return { data: decision ?? { code: 'DERIV_IDENTITY_MATCHED', account_ids: [real, demo] } };
                    },
                }),
            };
        },
        fetch: async (url, options) => {
            assert.equal(url, 'https://auth.deriv.com/oauth2/token');
            assert.equal(new URLSearchParams(options.body).get('code'), authorizationCode);
            calls.push('token-exchange');
            return result(200, { access_token: brokerToken, refresh_token: 'not-exposed', expires_in: 3600 });
        },
    });
    const run = async () => {
        const res = { setHeader() {} };
        await handler({ method: 'POST', headers: { host: 'dsmarttraders.com' } }, res);
        return res;
    };
    return { run, calls };
}

test('only an approved and paid Premium member reaches the Deriv exchange', async () => {
    for (const options of [{ member: false }, { entitled: false }]) {
        const { run, calls } = callback(options);
        assert.equal((await run()).code, 403);
        assert.deepEqual(calls, []);
    }
});

test('Deriv token is returned only after verifying the broker account set and Premium ownership', async () => {
    const { run, calls } = callback();
    const response = await run();
    assert.equal(response.code, 200);
    assert.equal(response.data.access_token, brokerToken);
    assert.equal(response.data.refresh_token, undefined);
    assert.equal(response.data.accounts[1].account_type, 'demo');
    assert.deepEqual(calls, ['token-exchange', 'list-accounts', 'check-identity']);
});

test('relink records verified accounts for review without issuing tokens or applying mismatch strikes', async () => {
    const relink = 'prchg_' + 's'.repeat(43);
    for (const proved of [true, false]) {
        const { run, calls } = callback({ relink, proved });
        const response = await run();
        assert.equal(response.code, proved ? 200 : 409);
        assert.equal(response.data.verified_for_review, proved ? true : undefined);
        assert.equal(response.data.access_token, undefined);
        assert.equal(response.data.refresh_token, undefined);
        assert.deepEqual(calls, ['token-exchange', 'list-accounts', 'record-relink-proof']);
    }
});

test('warnings and suspension never expose credentials; upstream and partial results are not strikes', async () => {
    for (const [code, attempts] of [['DERIV_IDENTITY_MISMATCH', 3], ['DERIV_IDENTITY_SUSPENDED', 4]]) {
        const { run } = callback({ decision: { code, attempts } });
        const response = await run();
        assert.equal(response.code, 403);
        assert.equal(response.data.attempts, attempts);
        assert.equal(response.data.access_token, undefined);
    }
    for (const options of [
        { brokerStatus: 504 },
        { accountPayload: { data: [{ account_id: real }, { malformed: true }] } },
        { accountPayload: { ...brokerAccounts, errors: [{ code: 'upstream' }] } },
    ]) {
        const { run, calls } = callback(options);
        assert.equal((await run()).code, 502);
        assert.deepEqual(calls, ['token-exchange', 'list-accounts']);
    }
});

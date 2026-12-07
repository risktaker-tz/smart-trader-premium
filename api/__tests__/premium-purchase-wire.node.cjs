const test = require('node:test');
const assert = require('node:assert/strict');
const { buyContract } = require('../_premium_handlers/_deriv');
const { authorizePurchase } = require('../_premium_handlers/_purchase_authorization');

const fixture = () => {
    const outgoing = [];
    const listeners = new Map();
    const socket = {
        addEventListener: (name, listener) => listeners.set(name, listener),
        removeEventListener: name => listeners.delete(name),
        send: text => {
            const data = JSON.parse(text);
            outgoing.push(data);
            listeners.get('message')({ data: JSON.stringify({ req_id: data.req_id, buy: { contract_id: 123, buy_price: 2 } }) });
        },
    };
    return { outgoing, socket: Promise.resolve(socket) };
};

test('purchase authorization waits for the already-open socket and sends exactly once', async () => {
    const { outgoing, socket } = fixture();
    let ready;
    const handshake = new Promise(resolve => { ready = resolve; });
    let checked = 0;
    const buying = buyContract({}, {
        proposal_id: 'quote', max_price: 2, authorize: async () => {
            checked++;
            return { expiresAt: Date.now() + 60_000 };
        },
    }, handshake);
    assert.equal(checked, 0);
    ready(await socket);
    assert.equal((await buying).contract_id, 123);
    assert.equal(checked, 1);
    assert.equal(outgoing.length, 1);
    assert.equal(outgoing[0].buy, 'quote');
});

test('deadline at actual WebSocket send, paused setting, unavailable and missing policy all fail closed', async () => {
    const { outgoing, socket } = fixture();
    for (const [reason, authorize] of [
        ['expired', async () => ({ expiresAt: Date.now() })],
        ['purchase_paused', async () => ({ reason: 'purchase_paused' })],
        ['unavailable', async () => { throw new Error('database unavailable'); }],
        ['unavailable', undefined],
    ]) {
        await assert.rejects(
            buyContract({}, { proposal_id: 'quote', max_price: 2, authorize }, socket),
            { purchaseAuthorization: reason },
        );
    }
    assert.equal(outgoing.length, 0);
});

test('the server uses one scoped RPC and rejects malformed or denied results', async () => {
    const calls = [];
    const stub = payload => ({ rpc: (...args) => ({
        abortSignal(signal) {
            assert(signal instanceof AbortSignal);
            calls.push(args);
            return Promise.resolve(payload);
        },
    }) });
    const client = stub({ data: { expires_at: '2026-12-07T10:59:59.123456+00:00' } });
    const args = { userId: 'owner', sessionId: 'session', generation: 4, engine: 'signal_lab' };
    assert.equal((await authorizePurchase(client, args)).expiresAt, Date.parse('2026-12-07T10:59:59.123Z'));
    assert.equal(JSON.stringify(calls), JSON.stringify([['fn_premium_purchase_authorization_linked', {
        p_user_id: 'owner', p_engine: 'signal_lab', p_session_id: 'session', p_expected_generation: 4, p_loginid: null,
    }]]));
    assert.equal((await authorizePurchase(stub({ data: { reason: 'expired' } }), args)).reason, 'expired');
    assert.equal((await authorizePurchase(stub({ data: { expires_at: 'bad' } }), args)).reason, 'unavailable');
});

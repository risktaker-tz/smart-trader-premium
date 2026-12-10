const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const base = 'https://dsmarttraders.com';
const origin = base + '/premium';
const workerSource = fs.readFileSync('worker/src/index.ts', 'utf8');
const dispatcherSource = fs.readFileSync('api/premium/[action].js', 'utf8');
const swSource = fs.readFileSync('public/service-worker.js', 'utf8');

function workerHarness(handler) {
    const ctx = {
        exports: {}, URL, Request, Response, Headers,
        fetch: async () => new Response('main'),
        require: key => key === './api-dispatch' ? { handlePremiumApi: handler } : {},
    };
    vm.runInNewContext(ts.transpileModule(workerSource, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    }).outputText, ctx);
    const shell = { fetch: async req => new Response(req.method === 'HEAD' ? null : '<!doctype html>', {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0' },
    }) };
    return { entry: ctx.exports.default, env: { ASSETS: shell } };
}

test('protects Premium HTML while preserving scope, access, and normal caching', async () => {
    const { entry, env } = workerHarness();
    for (const route of ['/home', '/services', '/offline.html']) {
        const result = await entry.fetch(new Request(origin + route), env);
        assert.equal(result.status, 200);
        assert.equal(result.headers.get('x-frame-options'), 'SAMEORIGIN');
        assert.equal(result.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
        assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(result.headers.get('cache-control'), 'public, max-age=0');
    }
    const oldInstall = await entry.fetch(new Request(origin + '/adminTZ/install'), env);
    assert.equal(oldInstall.status, 307);
    assert.equal(oldInstall.headers.get('location'), origin + '/adminTZ');
    assert.equal(oldInstall.headers.get('cache-control'), 'no-store');
    const callback = await entry.fetch(new Request(origin + '/callback', { method: 'HEAD' }), env);
    assert.equal(callback.status, 200);
    assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(callback.headers.get('cache-control'), 'no-store');
    const main = await entry.fetch(new Request(base + '/'), env);
    assert.equal(await main.text(), 'main');
    assert.equal(main.headers.get('x-frame-options'), null);
    const js = await entry.fetch(new Request(origin + '/static/js/dev.js'), {
        ASSETS: { fetch: async () => new Response('asset', { headers: { 'Content-Type': 'application/javascript', 'Cache-Control': 'public, immutable' } }) },
    });
    assert.equal(js.headers.get('cache-control'), 'public, immutable');
    assert.equal(js.headers.get('x-frame-options'), null);
});

test('unexpected API errors do not expose backend details; typed responses pass through', async () => {
    const error = workerHarness(async () => { throw new Error('synthetic internal exception'); });
    const action = new Request(origin + '/api/premium/config');
    const failed = await error.entry.fetch(action, error.env);
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { error: 'The Premium request could not be completed.' });
    const expected = workerHarness(async () => Response.json({ error: 'Authentication required' }, { status: 401 }));
    const denied = await expected.entry.fetch(action, expected.env);
    assert.equal(denied.status, 401);
    assert.deepEqual(await denied.json(), { error: 'Authentication required' });
});

test('shared dispatch keeps known validation responses and does not include internal error text', async () => {
    const ctx = { module: { exports: {} }, require: key => key.endsWith('/claim') ? (() => { throw new Error('internal tester detail'); })
        : ((_req, res) => { res.statusCode = 403; res.end(JSON.stringify({ error: 'Expected denial' })); }) };
    vm.runInNewContext(dispatcherSource, ctx);
    const call = async action => {
        const res = { setHeader() {}, end(data) { this.data = JSON.parse(data); } };
        await ctx.module.exports({ query: { action } }, res);
        return [res.statusCode, res.data.error];
    };
    assert.deepEqual(await call('claim'), [500, 'The Premium request could not be completed.']);
    assert.deepEqual(await call('admin'), [403, 'Expected denial']);
    assert.deepEqual(await call('unknown'), [404, 'Unknown premium API action']);
});

test('a missing hashed asset only notifies the requesting tab; ordinary network errors never broadcast', async () => {
    const listeners = {};
    const notifications = [];
    let status = 404;
    vm.runInNewContext(swSource, {
        URL, Response,
        fetch: async () => new Response(null, { status }),
        self: {
            registration: { scope: origin + '/' },
            addEventListener: (type, listener) => { listeners[type] = listener; },
            clients: { get: async id => ({ type: 'window', postMessage: payload => notifications.push([id, payload.type]) }) },
        },
    });
    async function load(clientId, path = '/static/js/async/chunk.js') {
        let sent;
        listeners.fetch({
            request: { url: origin + path, method: 'GET', destination: 'script', mode: 'cors' }, clientId,
            respondWith: response => { sent = response; },
        });
        return sent;
    }
    assert.equal((await load('requesting-tab')).status, 404);
    assert.deepEqual(notifications, [['requesting-tab', 'DS_CHUNK_LOAD_FAILED']]);
    await load('');
    status = 503;
    await load('another-tab');
    status = 404;
    await load('different-tab', '/assets/vendor.js');
    assert.equal(notifications.length, 1);
});

/** @jest-environment node */
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('worker/src/index.ts', 'utf8');
const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'));
const shell = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('public/service-worker.js', 'utf8');
const origin = 'https://dsmarttraders.com';
const upstream = jest.fn();
const ctx = { exports: {}, URL, Request, Response, fetch: upstream, require: () => ({}) };
vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, ctx);
const entry = ctx.exports.default;

test('keeps a distinct existing Premium install ID and local assets', () => {
    expect(manifest).toMatchObject({
        name: 'Smart Traders Premium', id: '/premium/', start_url: '/premium/', scope: '/premium/', display: 'standalone',
    });
    expect(manifest.icons.map(icon => icon.src).every(src => src.startsWith('/premium/'))).toBe(true);
    expect(manifest.icons.map(icon => icon.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
    expect(shell).toContain('<link rel="manifest" href="<%= PREMIUM_BASE %>/manifest.json"');
    expect(worker).toContain("path === 'manifest.json'");
    expect(worker).toContain("path.startsWith('api/')");
});

test('redirects the bare Premium URL into its own scope, preserving the query', async () => {
    const request = new Request(origin + '/premium?install=1');
    const result = await entry.fetch(request, {});
    expect(result.status).toBe(307);
    expect(result.headers.get('Location')).toBe(origin + '/premium/?install=1');
});

test('leaves the original app and its manifest on the original origin server', async () => {
    const request = new Request(origin + '/manifest.json');
    upstream.mockResolvedValue(Response.json({ id: '/' }));
    const response = await entry.fetch(request, {});
    expect(upstream).toHaveBeenCalledWith(request);
    expect(await response.json()).toEqual({ id: '/' });
});

test('serves Premium’s manifest, service worker, and fallback as assets, not SPA routes', async () => {
    const assets = { fetch: jest.fn(async request => new Response('asset', {
        headers: { 'Content-Type': new URL(request.url).pathname.endsWith('.html') ? 'text/html' : 'application/json' },
    })) };
    for (const path of ['/manifest.json', '/service-worker.js', '/offline.html']) {
        const result = await entry.fetch(new Request(origin + '/premium' + path), { ASSETS: assets });
        expect(result.status).toBe(200);
        expect(new URL(assets.fetch.mock.calls.at(-1)[0].url).pathname).toBe(path);
    }
});

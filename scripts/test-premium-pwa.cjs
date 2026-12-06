const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync('worker/src/index.ts', 'utf8');
const manifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'));
const shell = fs.readFileSync('index.html', 'utf8');
const worker = fs.readFileSync('public/service-worker.js', 'utf8');
const origin = 'https://dsmarttraders.com';
let upstreamRequest;
const upstream = async request => { upstreamRequest = request; return Response.json({ id: '/' }); };
const ctx = { exports: {}, URL, Request, Response, fetch: upstream, require: () => ({}) };
vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, ctx);
const entry = ctx.exports.default;

test('keeps a distinct existing Premium install ID and local assets', () => {
    for (const [key, value] of Object.entries({
        name: 'Smart Traders Premium', id: '/premium/', start_url: '/premium/?source=premium-launcher', scope: '/premium/', display: 'standalone',
    })) assert.equal(manifest[key], value);
    assert.ok(manifest.icons.every(icon => icon.src.startsWith('/premium/')));
    assert.ok(['192x192', '512x512'].every(size => manifest.icons.some(icon => icon.sizes === size)));
    assert.ok(shell.includes('<link rel="manifest" href="<%= PREMIUM_BASE %>/manifest.json"'));
    assert.ok(worker.includes("path === 'manifest.json'"));
    assert.ok(worker.includes("path.startsWith('api/')"));
});

test('redirects the bare Premium URL into its own scope, preserving the query', async () => {
    const request = new Request(origin + '/premium?install=1');
    const result = await entry.fetch(request, {});
    assert.equal(result.status, 307);
    assert.equal(result.headers.get('Location'), origin + '/premium/?install=1');
});

test('leaves the original app and its manifest on the original origin server', async () => {
    const request = new Request(origin + '/manifest.json');
    const response = await entry.fetch(request, {});
    assert.equal(upstreamRequest, request);
    assert.deepEqual(await response.json(), { id: '/' });
});

test('serves Premium’s manifest, service worker, and fallback as assets, not SPA routes', async () => {
    let assetPath;
    const assets = { fetch: async request => {
        assetPath = new URL(request.url).pathname;
        return new Response('asset', {
            headers: { 'Content-Type': assetPath.endsWith('.html') ? 'text/html' : 'application/json' },
        });
    } };
    for (const path of ['/manifest.json', '/service-worker.js', '/offline.html']) {
        const result = await entry.fetch(new Request(origin + '/premium' + path), { ASSETS: assets });
        assert.equal(result.status, 200);
        assert.equal(assetPath, path);
    }
});

test('Premium links use the versioned Gilded Porcelain artwork with valid PNG dimensions', () => {
    for (const icon of manifest.icons) {
        assert.match(icon.src, /^\/premium\/custom-logos\/gilded-porcelain-\d+(?:-maskable)?\.png$/);
        const png = fs.readFileSync(icon.src.replace('/premium/', 'public/'));
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), icon.sizes);
        assert.ok(worker.includes(icon.src.replace('/premium/', '/')));
    }
    const brand = fs.readFileSync('src/utils/premium/brand.ts', 'utf8');
    assert.ok(brand.includes('gilded-porcelain-192.png'));
    assert.ok(shell.includes('gilded-porcelain-180.png'));
    const apple = fs.readFileSync('public/custom-logos/gilded-porcelain-180.png');
    assert.equal(apple.readUInt32BE(16), 180);
    assert.equal(apple.readUInt32BE(20), 180);
});

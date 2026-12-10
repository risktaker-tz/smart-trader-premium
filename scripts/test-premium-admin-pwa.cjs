const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const code = readFileSync('public/admin-install.js', 'utf8');
const manifest = require('../public/admin-manifest.json');
const publicManifest = require('../public/manifest.json');
const origin = 'https://dsmarttraders.com';
const appId = origin + manifest.id;
const tick = () => new Promise(resolve => setImmediate(resolve));

function launch({ standalone = false, apple = false, related, install } = {}) {
    const listeners = {};
    const button = { disabled: false, addEventListener: (name, callback) => { listeners[name] = callback; } };
    const browser = {};
    const status = {};
    const window = { matchMedia: () => ({ matches: standalone }), addEventListener: (name, callback) => { listeners[name] = callback; } };
    const navigator = {
        userAgent: apple ? 'iPhone' : 'Android',
        ...(related ? { getInstalledRelatedApps: async () => related } : {}),
        ...(install ? { install } : {}),
    };
    const document = { getElementById: id => ({ install: button, browser, status })[id] };
    vm.runInNewContext(code, { document, window, navigator, location: new URL(origin + '/premium/adminTZ/install'), URL });
    return { button, browser, status, listeners };
}

test('Premium Admin has a scoped installer, its original ID, and distinct correctly sized icons', () => {
    const html = readFileSync('public/admin-install.html', 'utf8');
    assert.equal(manifest.id, '/premium/adminTZ');
    assert.notEqual(manifest.id, publicManifest.id);
    assert.equal(manifest.start_url, manifest.id);
    assert.ok('/premium/adminTZ/install'.startsWith(manifest.scope));
    assert.ok(html.includes('href="/premium/admin-manifest.json"'));
    assert.ok(html.includes('src="/premium/admin-install.js"'));
    assert.ok(html.includes('Smart Traders Premium Admin'));
    assert.equal(manifest.related_applications[0].id, appId);
    for (const icon of manifest.icons) {
        assert.ok(!publicManifest.icons.some(entry => entry.src === icon.src));
        const file = readFileSync(icon.src.replace('/premium/', 'public/'));
        assert.equal(file.readUInt32BE(16) + 'x' + file.readUInt32BE(20), icon.sizes);
    }
});

test('Main/Premium member/install from another origin never suppress the Admin offer', async () => {
    const a = launch({ standalone: true, related: [
        { platform: 'webapp', id: '/' }, { platform: 'webapp', id: '/premium/' },
        { platform: 'webapp', id: 'https://dsmarttraders.site/premium/adminTZ' },
        { platform: 'webapp', id: '/wrong', url: '/premium/admin-manifest.json' },
    ] });
    await tick();
    assert.equal(a.button.disabled, false);
    assert.equal(a.browser.hidden, false);
    assert.match(a.status.textContent, /regular browser|Chrome or Safari/);
});

test('only the exact Admin install is recognized, including Android URL-only replies', async () => {
    for (const match of [{ platform: 'webapp', id: appId }, { platform: 'webapp', url: '/premium/admin-manifest.json' }]) {
        const a = launch({ related: [match] });
        await tick();
        assert.equal(a.button.disabled, true);
        assert.equal(a.button.textContent, 'Premium Admin Installed');
    }
});

test('native prompt is offered even in another app window; cancel or reject can retry', async () => {
    const a = launch({ standalone: true });
    for (const outcome of ['dismissed', 'accepted']) {
        let called = 0;
        a.listeners.beforeinstallprompt({
            preventDefault() {},
            async prompt() { called++; },
            userChoice: Promise.resolve({ outcome }),
        });
        await a.listeners.click();
        assert.equal(called, 1);
        assert.equal(a.button.disabled, outcome === 'accepted');
    }
});

test('targeted install API and manual fallbacks only report an exact installation', async () => {
    const wrong = launch({ install: async () => ({ webAppId: origin + '/premium/' }) });
    await wrong.listeners.click();
    assert.equal(wrong.button.disabled, false);
    const right = launch({ install: async () => ({ manifestId: appId }) });
    await right.listeners.click();
    assert.equal(right.button.disabled, true);
    const standard = launch({ install: async () => ({}) });
    await standard.listeners.click();
    assert.equal(standard.button.disabled, true);
    const iPhone = launch({ apple: true });
    await iPhone.listeners.click();
    assert.match(iPhone.status.textContent, /Add to Home Screen/);
});

test('fresh Admin identity stays inside Admin and cannot overwrite the original installs', () => {
    const fresh = require('../public/admin-app-manifest.json');
    assert.equal(fresh.id, '/premium/adminTZ/pwa-v2');
    assert.notEqual(fresh.id, manifest.id);
    assert.notEqual(fresh.id, publicManifest.id);
    assert.notEqual(fresh.start_url, manifest.start_url);
    assert.equal(new URL(fresh.start_url, origin).pathname, manifest.start_url);
    assert.ok(fresh.start_url.startsWith(fresh.scope));
    assert.deepEqual(fresh.icons, manifest.icons);
    assert.deepEqual(fresh.related_applications, [{
        platform: 'webapp', id: origin + fresh.id, url: '/premium/admin-app-manifest.json',
    }]);
});

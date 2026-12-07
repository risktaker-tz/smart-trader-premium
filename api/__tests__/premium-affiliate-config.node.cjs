const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const root = path.resolve(__dirname, '../..');
const affiliate = require('../../src/lib/deriv-affiliate');
const { normalizeDerivAffiliateUrl } = affiliate;
const { sendJson } = require('../_security');
const read = relativePath => fs.readFileSync(path.join(root, relativePath), 'utf8');
const load = (source, requireMock, environment = process, fetchMock) => {
    const module = { exports: {} };
    new Function('module', 'exports', 'require', 'process', 'fetch', 'window', source)(
        module, module.exports, requireMock, environment, fetchMock, undefined
    );
    return module.exports;
};

const newFixture = () => {
    const reads = [];
    let saved;
    let databaseError = null;
    const privateSettings = { app_name: 'Smart Traders Premium', supabase_service_role_key: 'never disclose' };
    const config = load(read('api/_premium_handlers/config.js'), dep => {
        if (dep === '../../src/lib/deriv-affiliate') return affiliate;
        if (dep === '../../src/lib/range-trader/gold-rise-fall') return { GOLD_MIN_SETTING: 'gold-min', goldMinimum: () => 300 };
        if (dep === './_autonomous_duration') return { resolveMinAutonomousSeconds: () => 900 };
        if (dep === './_strategy_posts') return {};
        if (dep === './_prem') return {
            serviceClient: () => ({
                from: table => {
                    reads.push(['from', table]);
                    return { select: field => {
                        reads.push(['select', field]);
                        return { eq: (key, value) => {
                            reads.push(['eq', key, value]);
                            return { maybeSingle: async () => ({
                                data: saved === undefined ? null : { value: saved },
                                error: databaseError,
                            }) };
                        } };
                    } };
                },
            }),
            getAppSettings: async () => privateSettings,
            prepareCors: () => {},
            consumeRateLimit: () => ({ allowed: true }),
            sendJson,
        };
        throw Error(dep);
    });
    const request = async (view = 'affiliate', method = 'GET') => {
        const response = {
            headers: {},
            setHeader(key, value) { this.headers[key] = value; },
            end(body) { this.payload = body; },
        };
        await config({ method, query: { view } }, response);
        return { status: response.statusCode, headers: response.headers, json: () => JSON.parse(response.payload) };
    };
    const fetchCalls = [];
    let invalidApiPayload;
    const settings = load(ts.transpileModule(read('src/utils/supabase/appSettings.ts'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, dep => {
        if (dep === '../../lib/deriv-affiliate.js') return affiliate;
        if (dep === './adminApi' || dep === './client') return {};
        if (dep === '@/utils/premium/deriv-session-storage') return { premiumDerivKey: name => 'premium.deriv.' + name };
        throw Error('Unexpected dependency ' + dep);
    }, { env: { PREMIUM_BASE_PATH: '/premium' } }, async (url, options) => {
        fetchCalls.push([url, options.cache, options.credentials]);
        if (invalidApiPayload !== undefined) return { ok: true, json: async () => invalidApiPayload };
        const result = await request();
        return { ok: result.status === 200, json: result.json };
    });
    return { request, reads, fetchCalls, settings, save: value => { saved = value; },
        failDb: () => { databaseError = Error('Unavailable'); }, corruptApi: value => { invalidApiPayload = value; } };
};

test('the next signup resolves the newly saved URL through a no-store single-field read', async () => {
    const fixture = newFixture();
    const first = 'https://track.deriv.com/_FirstToken/1/';
    const second = 'https://hub.deriv.com/tradershub/signup?t=SecondToken&utm_campaign=Trading';
    fixture.save(first);
    assert.equal(await fixture.settings.getAffiliateLinkFromDatabase(), first);
    fixture.save(second);
    assert.equal(await fixture.settings.getAffiliateLinkFromDatabase(), second);
    assert.deepEqual(fixture.reads, [
        ['from', 'app_settings'], ['select', 'value'], ['eq', 'key', 'affiliate_link'],
        ['from', 'app_settings'], ['select', 'value'], ['eq', 'key', 'affiliate_link'],
    ]);
    assert(fixture.fetchCalls.every(call =>
        call.join('|') === '/premium/api/premium/config?view=affiliate|no-store|omit'));
    const published = await fixture.request();
    assert.equal(published.headers['Cache-Control'], 'no-store');
    assert.deepEqual(published.json(), { affiliate_link: second });
    const normalConfig = (await fixture.request('')).json();
    assert.equal(normalConfig.app_name, 'Smart Traders Premium');
    assert.equal(normalConfig.min_autonomous_seconds, 900);
    assert.equal(normalConfig.gold_min_autonomous_seconds, 300);
    assert.equal(normalConfig.supabase_service_role_key, undefined);
    assert.equal(normalConfig.affiliate_link, undefined);
});

test('official published signup URL formats survive normalization', () => {
    for (const link of [
        'https://track.deriv.com/_AlreadySavedRealFormat/1/',
        'https://deriv.com/signup?sidc=D1-ABC&utm_campaign=dynamicworks&utm_medium=affiliate&utm_source=CU00001',
        'https://hub.deriv.com/tradershub/signup?t=TOKEN&utm_campaign=CAMPAIGN',
    ]) assert.equal(normalizeDerivAffiliateUrl(' ' + link + ' '), link);
});

test('rejects spoofed hosts, unsafe schemes, arbitrary paths or redirect parameters; missing/unavailable values never produce a destination', async () => {
    const fixture = newFixture();
    const invalid = [
        'javascript:alert(1)',
        'http://track.deriv.com/_id/1/',
        '//track.deriv.com/_id/1/',
        'https://track.deriv.com.example.invalid/_id/1/',
        'https://track.deriv.com@bad.invalid/_id/1/',
        'https://me:password@track.deriv.com/_id/1/',
        'https://track.deriv.com:8443/_id/1/',
        'https://track.deriv.com/redirect?to=bad',
        'https://deriv.com/other',
        'https://deriv.com/signup?next=https%3A%2F%2Fbad.invalid',
        'https://deriv.com/signup?utm_campaign=https%3A%2F%2Fbad.invalid',
        'https://deriv.com/signup#anything',
        'https://track.deriv.com/_id/1/\nignored',
    ];
    for (const link of invalid) {
        assert.equal(normalizeDerivAffiliateUrl(link), null, link);
        fixture.save(link);
        assert.deepEqual((await fixture.request()).json(), { affiliate_link: null });
    }
    fixture.save(undefined);
    assert.equal(await fixture.settings.getAffiliateLinkFromDatabase(), null);
    fixture.failDb();
    assert.equal((await fixture.request()).status, 503);
    assert.deepEqual((await fixture.request()).json(), { affiliate_link: null });
    assert.equal(await fixture.settings.getAffiliateLinkFromDatabase(), null);
    fixture.corruptApi({ affiliate_link: 'https://malicious.invalid/signup' });
    assert.equal(await fixture.settings.getAffiliateLinkFromDatabase(), null);
    assert.equal((await fixture.request('affiliate', 'POST')).status, 405);
});

test('landing and guest header share the click-time resolver while login stays on existing OAuth', () => {
    for (const file of ['src/hooks/useAuthActions.ts', 'src/components/layout/header/header.tsx']) {
        const code = read(file);
        assert.match(code, /useDerivSignup\(\)/);
        assert.match(code, /await generateDerivOAuthUrl\(/);
        assert.doesNotMatch(code, /track\.deriv\.com|DEFAULT_AFFILIATE_LINK/);
    }
    for (const file of ['hero-section', 'landing-header', 'cta-section']) {
        const code = read(`src/pages/landing/components/${file}.tsx`);
        assert.match(code, /onClick=\{handleSignUp\}/);
        assert.match(code, /signupUnavailable.*role="alert"/);
    }
});

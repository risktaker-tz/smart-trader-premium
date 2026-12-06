const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DEFAULT_MIN_AUTONOMOUS_SECONDS, parseMinAutonomousSeconds, resolveMinAutonomousSeconds } =
    require('../_premium_handlers/_autonomous_duration');

test('the missing-setting default is fifteen minutes', () => {
    assert.equal(DEFAULT_MIN_AUTONOMOUS_SECONDS, 900);
    for (const value of [undefined, null, '', 'junk', '0', '-1', '2.5', 'Infinity']) {
        assert.equal(parseMinAutonomousSeconds(value), null);
        assert.equal(resolveMinAutonomousSeconds(value), 900);
    }
});

test('saved positive whole seconds override the default', () => {
    for (const value of ['300', '600', '900', ' 450 ', '120']) {
        assert.equal(parseMinAutonomousSeconds(value), Number(value));
        assert.equal(resolveMinAutonomousSeconds(value), Number(value));
    }
});

test('API config and Worker session entitlement share the duration default; session mode gates are preserved', () => {
    for (const file of ['api/_premium_handlers/config.js', 'api/_premium_handlers/_prem.js', 'api/_premium_handlers/_range_store.js']) {
        assert.match(fs.readFileSync(file, 'utf8'), /resolveMinAutonomousSeconds\((settings|map)\.premium_min_autonomous_seconds\)/);
    }
    const sessions = fs.readFileSync('api/_premium_handlers/sessions.js', 'utf8');
    assert.match(sessions, /mode === 'autonomous' && durationSeconds < settings\.minAutonomousSeconds/);
    assert.ok(899 < resolveMinAutonomousSeconds());
    assert.equal(900 < resolveMinAutonomousSeconds(), false);
    assert.ok(300 < resolveMinAutonomousSeconds('600'));
});

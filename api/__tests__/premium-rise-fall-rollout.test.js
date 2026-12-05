const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const sandbox = { exports: {} };
vm.runInNewContext(ts.transpileModule(fs.readFileSync('worker/src/rise-fall-rollout.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText, sandbox);
const { getDemoRollout, canStartDemoRollout } = sandbox.exports;

test('the release accepts only the selected Demo member and a bounded number of purchases', () => {
    const rollout = getDemoRollout({ RISE_FALL_DEMO_MEMBER: 'owner', RISE_FALL_DEMO_LOGIN: 'demo' });
    const account = { member: 'owner', login: 'demo', isVirtual: true, tradeLimit: 2 };
    expect(canStartDemoRollout(rollout, account)).toBe(true);
    expect(canStartDemoRollout(rollout, { ...account, member: 'other' })).toBe(false);
    expect(canStartDemoRollout(rollout, { ...account, login: 'other' })).toBe(false);
    expect(canStartDemoRollout(rollout, { ...account, isVirtual: false })).toBe(false);
    expect(canStartDemoRollout(rollout, { ...account, tradeLimit: 0 })).toBe(false);
    expect(canStartDemoRollout(rollout, { ...account, tradeLimit: 3 })).toBe(false);
    expect(getDemoRollout({ RISE_FALL_DEMO_MEMBER: 'owner' })).toBeNull();
});

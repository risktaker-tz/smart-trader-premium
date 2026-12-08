import { automaticRecoveryClaim, createChunkRecovery, isPremiumChunkUrl } from '../chunk-recovery';

const href = 'https://dsmarttraders.com/premium/home?view=compact#trading_journal';
beforeEach(() => sessionStorage.clear());

test('startup recovery preserves location and cannot loop across documents', () => {
    let activeHref = href;
    let now = 500_000;
    const navigate = jest.fn((next: string) => { activeHref = next; });
    const offerRetry = jest.fn();
    const env = {
        href: () => activeHref, now: () => now, online: () => true, isStarting: () => true,
        claimAutomatic: (time: number) => automaticRecoveryClaim(sessionStorage, time), navigate, offerRetry,
    };
    const first = createChunkRecovery(env);
    first(); first();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(activeHref).toBe('https://dsmarttraders.com/premium/home?view=compact&app_refresh=500000#trading_journal');
    now += 50;
    const afterReload = createChunkRecovery(env);
    afterReload(); afterReload();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(offerRetry).toHaveBeenCalledTimes(1);
    activeHref = href; // The app may remove the recovery query as tabs change.
    createChunkRecovery(env)();
    expect(navigate).toHaveBeenCalledTimes(1);
});

test('open workspaces and offline startup require an explicit action before reloading', () => {
    let online = false;
    let starting = true;
    const navigate = jest.fn();
    const offerRetry = jest.fn();
    const claimAutomatic = jest.fn(() => true);
    const env = {
        href: () => href, now: () => 500_000, online: () => online, isStarting: () => starting,
        claimAutomatic, navigate, offerRetry,
    };
    createChunkRecovery(env)();
    offerRetry.mock.calls[0][0]();
    expect(navigate).not.toHaveBeenCalled();
    online = true;
    starting = false;
    createChunkRecovery(env)();
    expect(claimAutomatic).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    offerRetry.mock.calls[1][0]();
    expect(navigate).toHaveBeenCalledTimes(1);
});

test('unavailable session storage prevents automatic navigation', () => {
    expect(automaticRecoveryClaim({ getItem: () => { throw new Error('Unavailable'); }, setItem: jest.fn() }, 500_000)).toBe(false);
});

test('recognizes only Premium JS and CSS, not other apps or non-asset requests', () => {
    expect(isPremiumChunkUrl('/premium/static/js/async/12.hash.js', href)).toBe(true);
    expect(isPremiumChunkUrl('/premium/static/css/index.css', href)).toBe(true);
    expect(isPremiumChunkUrl('/static/js/app.js', href)).toBe(false);
    expect(isPremiumChunkUrl('https://third-party.test/premium/static/js/app.js', href)).toBe(false);
    expect(isPremiumChunkUrl('/premium/api/premium/trading-journal', href)).toBe(false);
});

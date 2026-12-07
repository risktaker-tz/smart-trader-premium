import { performVersionCheck } from '../version-check';

jest.mock('js-cookie', () => ({ remove: jest.fn() }), { virtual: true });

const main = 'sb-dlqubqbeemtjrqdbrvag-auth-token';
const premium = 'sb-udbvdzrjufeiftyzngea-auth-token';
const protectedKeys = [
    main, premium, `${premium}-code-verifier`, `${main}-user`,
    `${premium}-flows-code-verifier`, `${premium}-flow-test-flow-code-verifier`,
    'session_token', 'accountsList', 'config.app_id', 'auth.api_mode',
];
const staleKeys = ['workspace_old', 'cache_old', 'sb-unrelated-cache', `${premium}-unrelated`, ''];

beforeEach(() => localStorage.clear());
afterEach(() => jest.restoreAllMocks());

test('stale-version cleanup preserves both project sessions without touching the auth values', () => {
    localStorage.setItem('bot_version', '1');
    [...protectedKeys, ...staleKeys].forEach((key, index) => localStorage.setItem(key, String(index)));
    const clear = jest.spyOn(Storage.prototype, 'clear');
    const get = jest.spyOn(Storage.prototype, 'getItem');
    const set = jest.spyOn(Storage.prototype, 'setItem');
    const remove = jest.spyOn(Storage.prototype, 'removeItem');

    performVersionCheck();

    expect(clear).not.toHaveBeenCalled();
    expect(get.mock.calls).toEqual([['bot_version']]);
    expect(set.mock.calls).toEqual([['bot_version', '2']]);
    expect(remove.mock.calls.map(args => args[0]).sort()).toEqual([...staleKeys].sort());
    protectedKeys.forEach((key, index) => expect(localStorage.getItem(key)).toBe(String(index)));
    staleKeys.forEach(key => expect(localStorage.getItem(key)).toBeNull());
});

test('an absent version marker triggers cleanup but not a session reset', () => {
    localStorage.setItem(premium, 'session');
    localStorage.setItem('workspace_old', 'stale');
    performVersionCheck();
    expect(localStorage.getItem(premium)).toBe('session');
    expect(localStorage.getItem('workspace_old')).toBeNull();
    expect(localStorage.getItem('bot_version')).toBe('2');
});

test('a matching version is a no-op', () => {
    localStorage.setItem('bot_version', '2');
    localStorage.setItem('workspace_old', 'keep on matching version');
    const remove = jest.spyOn(Storage.prototype, 'removeItem');
    performVersionCheck();
    expect(remove).not.toHaveBeenCalled();
    expect(localStorage.getItem('workspace_old')).toBe('keep on matching version');
});

import { consumeStoredOauthReturnPath, setStoredOauthReturnPath } from '../deriv-oauth';

describe('Deriv OAuth return paths', () => {
    beforeEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
    });

    it('returns once to a stored same-origin admin route', () => {
        expect(setStoredOauthReturnPath('/admin_tz#statics')).toBe(true);
        expect(consumeStoredOauthReturnPath('/home?account=USD')).toBe('/admin_tz#statics');
        expect(consumeStoredOauthReturnPath('/home?account=USD')).toBe('/home?account=USD');
    });

    it('rejects external and callback return targets', () => {
        expect(setStoredOauthReturnPath('https://example.com/admin_tz')).toBe(false);
        expect(setStoredOauthReturnPath('/callback')).toBe(false);
        expect(consumeStoredOauthReturnPath('/home')).toBe('/home');
    });

    it('uses local storage when session storage is unavailable', () => {
        expect(setStoredOauthReturnPath('/admin_tz#statics')).toBe(true);
        window.sessionStorage.removeItem('deriv_oauth_return_path');
        expect(consumeStoredOauthReturnPath('/home')).toBe('/admin_tz#statics');
        expect(window.localStorage.getItem('deriv_oauth_return_path')).toBeNull();
    });
});

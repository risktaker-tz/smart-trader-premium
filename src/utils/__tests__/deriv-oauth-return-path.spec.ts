import { clearStoredOauthReturnPath, consumeStoredOauthReturnPath, setStoredOauthReturnPath } from '../deriv-oauth';

describe('Deriv OAuth return paths', () => {
    beforeEach(() => {
        window.localStorage.clear();
        window.sessionStorage.clear();
    });

    it('returns once to a stored same-origin admin route', () => {
        expect(setStoredOauthReturnPath('/admin_tz#statics')).toBe(true);
        expect(consumeStoredOauthReturnPath('/home?account=USD')).toBe('/premium/admin_tz#statics');
        expect(consumeStoredOauthReturnPath('/home?account=USD')).toBe('/premium/home?account=USD');
    });

    it('rejects external and callback return targets', () => {
        expect(setStoredOauthReturnPath('https://example.com/admin_tz')).toBe(false);
        expect(setStoredOauthReturnPath('/callback')).toBe(false);
        expect(consumeStoredOauthReturnPath('/home')).toBe('/premium/home');
    });

    it('ignores saved root state and keeps an already prefixed destination', () => {
        localStorage.setItem('deriv_oauth_return_path', '/');
        expect(consumeStoredOauthReturnPath('/home')).toBe('/premium/home');
        expect(setStoredOauthReturnPath('/premium/payments?x=1#deposit')).toBe(true);
        expect(consumeStoredOauthReturnPath('/home')).toBe('/premium/payments?x=1#deposit');
        expect(setStoredOauthReturnPath('/premium/callback')).toBe(false);
    });

    it('clears the Premium return path on logout while preserving the root app’s path', () => {
        localStorage.setItem('deriv_oauth_return_path', '/home#root');
        setStoredOauthReturnPath('/admin_tz');
        clearStoredOauthReturnPath();
        expect(consumeStoredOauthReturnPath('/home')).toBe('/premium/home');
        expect(localStorage.getItem('deriv_oauth_return_path')).toBe('/home#root');
    });

    it('uses local storage when session storage is unavailable', () => {
        expect(setStoredOauthReturnPath('/admin_tz#statics')).toBe(true);
        window.sessionStorage.removeItem('premium_deriv_oauth_return_path');
        expect(consumeStoredOauthReturnPath('/home')).toBe('/premium/admin_tz#statics');
        expect(window.localStorage.getItem('premium_deriv_oauth_return_path')).toBeNull();
    });
});

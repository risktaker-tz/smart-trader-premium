import { webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import { generateDerivOAuthUrl, generateDerivStatisticsOAuthUrl, setStoredStatisticsOauthReturnPath } from '../deriv-oauth';

// Node's webcrypto backs the PKCE helpers (jsdom does not implement subtle).

// The admin App Statistics grant (`trade payment application_read`) is
// rejected for the Premium OAuth client — Deriv answers "The OAuth 2.0 Client
// is not allowed to request scope 'payment'". The statistics flow therefore
// rides the main site admin's client + /callback redirect + storage keys,
// exactly the flow that works on dsmarttraders.com/admin_tz, while the member
// login flow stays untouched on the Premium client.
describe('statistics OAuth rides the main site client', () => {
    beforeAll(() => {
        Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
        if (typeof window.TextEncoder === 'undefined') {
            Object.defineProperty(window, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
        }
    });

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('builds the statistics grant on the main site client with the origin /callback redirect', async () => {
        const url = new URL(await generateDerivStatisticsOAuthUrl('trade payment application_read'));
        expect(url.searchParams.get('client_id')).toBe('33Iv4avyjrjcCHpv0zWZi');
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/callback`);
        expect(url.searchParams.get('scope')).toBe('trade payment application_read');
        expect(url.searchParams.get('response_type')).toBe('code');
        expect(url.searchParams.get('code_challenge_method')).toBe('S256');
        expect(url.searchParams.get('code_challenge')).toBeTruthy();
    });

    it('honours the same config overrides the main site honours', async () => {
        localStorage.setItem('config.app_id', 'configured-main-client');
        localStorage.setItem('config.redirect_url', `${window.location.origin}/callback`);
        const url = new URL(await generateDerivStatisticsOAuthUrl('trade payment application_read'));
        expect(url.searchParams.get('client_id')).toBe('configured-main-client');
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/callback`);
    });

    it('rejects unsafe configured redirects and falls back to the origin /callback', async () => {
        localStorage.setItem('config.redirect_url', 'https://evil.example/callback');
        const url = new URL(await generateDerivStatisticsOAuthUrl('trade payment application_read'));
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/callback`);
    });

    it('stores the PKCE pair under the MAIN keys so the main /callback owns the exchange', async () => {
        const url = new URL(await generateDerivStatisticsOAuthUrl('trade payment application_read'));
        expect(sessionStorage.getItem('deriv_oauth_state')).toBe(url.searchParams.get('state'));
        expect(localStorage.getItem('deriv_oauth_state')).toBe(url.searchParams.get('state'));
        expect(sessionStorage.getItem('deriv_oauth_code_verifier')).toBeTruthy();
        // The premium member-flow keys stay untouched.
        expect(sessionStorage.getItem('premium_deriv_oauth_state')).toBeNull();
        expect(sessionStorage.getItem('premium_deriv_oauth_code_verifier')).toBeNull();
    });

    it('returns to the premium statistics deep link through the main return-path key', () => {
        expect(setStoredStatisticsOauthReturnPath('/admin_tz#statics')).toBe(true);
        expect(localStorage.getItem('deriv_oauth_return_path')).toBe('/premium/admin_tz#statics');
        expect(sessionStorage.getItem('deriv_oauth_return_path')).toBe('/premium/admin_tz#statics');
        // Cross-origin and callback paths stay rejected.
        expect(setStoredStatisticsOauthReturnPath('https://example.com/x')).toBe(false);
        expect(setStoredStatisticsOauthReturnPath('/callback')).toBe(false);
    });

    it('leaves the member login flow on the Premium client and callback', async () => {
        const url = new URL(await generateDerivOAuthUrl());
        expect(url.searchParams.get('client_id')).toBe(process.env.APP_ID?.trim() || '3558zVCzEQFe4ptsXiUHR');
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/premium/callback`);
    });
});

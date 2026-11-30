import { webcrypto } from 'crypto';
import { TextEncoder as NodeTextEncoder } from 'util';
import { generateDerivOAuthUrl, normalizeDerivOAuthScopes, PAYMENT_OAUTH_SCOPES } from '../deriv-oauth';

// Node's webcrypto backs the PKCE helpers (jsdom does not implement subtle).

describe('layered Deriv OAuth scopes', () => {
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

    it('keeps everyday logins trade-only — the default grant never asks for payment scopes', async () => {
        const url = new URL(await generateDerivOAuthUrl());
        expect(url.searchParams.get('scope')).toBe('trade');
    });

    it('grants the full payment scope set only when the deposit/withdraw area asks for it', async () => {
        expect(PAYMENT_OAUTH_SCOPES).toBe('trade payment account_manage');

        const url = new URL(await generateDerivOAuthUrl(PAYMENT_OAUTH_SCOPES));
        expect(url.searchParams.get('scope')).toBe('trade payment account_manage');
    });

    it('uses the Premium client and callback even after configuring the root app', async () => {
        localStorage.setItem('config.app_id', 'root-app-id');
        localStorage.setItem('config.redirect_url', `${window.location.origin}/callback`);
        const url = new URL(await generateDerivOAuthUrl());
        expect(url.searchParams.get('client_id')).toBe(process.env.APP_ID?.trim() || '3558zVCzEQFe4ptsXiUHR');
        expect(url.searchParams.get('redirect_uri')).toBe(`${window.location.origin}/premium/callback`);
    });

    it('normalizes scopes without ever adding one', () => {
        expect(normalizeDerivOAuthScopes('trade')).toBe('trade');
        expect(normalizeDerivOAuthScopes('trade payment')).toBe('trade payment');
        expect(normalizeDerivOAuthScopes(undefined)).toBe('trade payment');
        expect(normalizeDerivOAuthScopes('')).toBe('trade payment');
        expect(normalizeDerivOAuthScopes('payments')).toBe('payment');
        expect(normalizeDerivOAuthScopes('  trade   payments  ')).toBe('trade payment');
        expect(normalizeDerivOAuthScopes('trade payment payment account_manage')).toBe('trade payment account_manage');
    });

    it('stores the PKCE pair for the callback', async () => {
        const url = new URL(await generateDerivOAuthUrl());
        expect(sessionStorage.getItem('premium_deriv_oauth_state')).toBe(url.searchParams.get('state'));
        expect(sessionStorage.getItem('premium_deriv_oauth_code_verifier')).toBeTruthy();
    });
});

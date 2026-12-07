import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import {
    discardPaymentPermissionSnapshot,
    hasActivePaymentPermission,
    restorePrimarySession,
    snapshotPrimarySessionForPaymentReconnect,
} from '../payment-permission';

const SNAPSHOT_KEY = premiumDerivKey('payment_permission_primary_session');

const seedPrimarySession = () => {
    localStorage.setItem(premiumDerivKey('accountsList'), JSON.stringify({ CR9001: 'trade-token' }));
    localStorage.setItem(premiumDerivKey('clientAccounts'), JSON.stringify({ CR9001: { token: 'trade-token' } }));
    localStorage.setItem(premiumDerivKey('client_account_details'), '[]');
    localStorage.setItem(premiumDerivKey('client.accounts'), '[]');
    localStorage.setItem(premiumDerivKey('callback_token'), 'trade-token');
    localStorage.setItem(premiumDerivKey('authToken'), 'trade-token');
    localStorage.setItem(premiumDerivKey('session_token'), 'trade-token');
    localStorage.setItem(premiumDerivKey('currency'), 'USD');
    localStorage.setItem(premiumDerivKey('active_loginid'), 'CR9001');
    localStorage.setItem(premiumDerivKey('auth.api_mode'), 'deriv_v1');
    sessionStorage.setItem(premiumDerivKey('account_token_map'), JSON.stringify({ CR9001: 'trade-token' }));
    sessionStorage.setItem(premiumDerivKey('first_account_selected'), 'true');
    sessionStorage.setItem(premiumDerivKey('first_account_loginid'), 'CR9001');
};

const elevateSession = () => {
    localStorage.setItem(premiumDerivKey('authToken'), 'payment-token');
    localStorage.setItem(premiumDerivKey('session_token'), 'payment-token');
    localStorage.setItem(premiumDerivKey('callback_token'), 'payment-token');
    localStorage.setItem(premiumDerivKey('auth.token_scopes'), 'trade payment account_manage');
    sessionStorage.setItem(premiumDerivKey('account_token_map'), JSON.stringify({ CR9001: 'payment-token' }));
};

describe('payment permission session snapshot', () => {
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('captures the primary session before the grant and never overwrites it for the same account', () => {
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();

        const first = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || '{}');
        expect(first.active_loginid).toBe('CR9001');
        expect(first.local.authToken).toBe('trade-token');
        expect(first.session.account_token_map).toBe(JSON.stringify({ CR9001: 'trade-token' }));

        // The elevated session replaces the live keys; a second reconnect in
        // the same account must keep the ORIGINAL trade-only snapshot.
        elevateSession();
        snapshotPrimarySessionForPaymentReconnect();

        const kept = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || '{}');
        expect(kept.local.authToken).toBe('trade-token');
        expect(kept.local['auth.token_scopes']).toBeNull();
    });

    it('replaces the snapshot when the active account changes', () => {
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();

        localStorage.setItem(premiumDerivKey('active_loginid'), 'CR9002');
        localStorage.setItem(premiumDerivKey('authToken'), 'cr2-trade-token');
        snapshotPrimarySessionForPaymentReconnect();

        const replaced = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) || '{}');
        expect(replaced.active_loginid).toBe('CR9002');
        expect(replaced.local.authToken).toBe('cr2-trade-token');
    });

    it('does nothing when there is no active session to preserve', () => {
        snapshotPrimarySessionForPaymentReconnect();
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull();
    });

    it('restores the trade-only session and retires the snapshot', () => {
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();
        elevateSession();

        expect(restorePrimarySession()).toBe('restored');
        expect(localStorage.getItem(premiumDerivKey('authToken'))).toBe('trade-token');
        expect(localStorage.getItem(premiumDerivKey('session_token'))).toBe('trade-token');
        expect(localStorage.getItem(premiumDerivKey('auth.token_scopes'))).toBeNull();
        expect(sessionStorage.getItem(premiumDerivKey('account_token_map'))).toBe(JSON.stringify({ CR9001: 'trade-token' }));
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull();
    });

    it('never swaps accounts: a snapshot for another loginid is discarded, not restored', () => {
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();

        // A different account logged in after the snapshot was taken.
        localStorage.setItem(premiumDerivKey('active_loginid'), 'CR9002');
        localStorage.setItem(premiumDerivKey('authToken'), 'cr2-token');

        expect(restorePrimarySession()).toBe('account-mismatch');
        expect(localStorage.getItem(premiumDerivKey('authToken'))).toBe('cr2-token');
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull();
    });

    it('reports a missing snapshot', () => {
        expect(restorePrimarySession()).toBe('missing');
    });

    it('discards the snapshot on demand', () => {
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();
        discardPaymentPermissionSnapshot();
        expect(localStorage.getItem(SNAPSHOT_KEY)).toBeNull();
        expect(restorePrimarySession()).toBe('missing');
    });

    it('detects an elevated session from the snapshot or the stored token scopes', () => {
        // Nothing held: not elevated.
        expect(hasActivePaymentPermission()).toBe(false);

        // A stored grant that carries the payment scope: elevated.
        localStorage.setItem(premiumDerivKey('auth.token_scopes'), 'trade payment account_manage');
        expect(hasActivePaymentPermission()).toBe(true);

        // A trade-only grant: not elevated.
        localStorage.setItem(premiumDerivKey('auth.token_scopes'), 'trade');
        expect(hasActivePaymentPermission()).toBe(false);

        // A snapshot for the current account is enough on its own (older
        // sessions never stored scopes).
        seedPrimarySession();
        snapshotPrimarySessionForPaymentReconnect();
        expect(hasActivePaymentPermission()).toBe(true);

        // A snapshot for ANOTHER account does not elevate this session.
        discardPaymentPermissionSnapshot();
        localStorage.setItem(premiumDerivKey('active_loginid'), 'CR9002');
        snapshotPrimarySessionForPaymentReconnect();
        localStorage.setItem(premiumDerivKey('active_loginid'), 'CR9001');
        expect(hasActivePaymentPermission()).toBe(false);
    });

    it('treats junk snapshot payloads as no snapshot', () => {
        localStorage.setItem(SNAPSHOT_KEY, 'not-json{');
        expect(hasActivePaymentPermission()).toBe(false);
        expect(restorePrimarySession()).toBe('missing');

        localStorage.setItem(SNAPSHOT_KEY, '{"active_loginid":""}');
        expect(hasActivePaymentPermission()).toBe(false);
    });
});

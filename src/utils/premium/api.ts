/**
 * Smart Traders Premium — membership API client.
 * Every request carries the Supabase Auth JWT; the server re-derives all
 * entitlements from the database. No premium state is trusted from storage.
 */
import { supabase } from '@/utils/supabase/client';
import { isVerifiedPremiumDerivAccount, premiumDerivKey } from './deriv-session-storage';

const API_BASE = `${process.env.PREMIUM_BASE_PATH || '/premium'}/api/premium`;

const getAuthHeaders = async (): Promise<Record<string, string>> => {
    try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    } catch {
        return {};
    }
};

export const premiumRequest = async <T = any>(
    path: string,
    options: { method?: string; body?: any; query?: Record<string, string>; sessionToken?: string; signal?: AbortSignal } = {}
): Promise<{ ok: boolean; status: number; data: T | null; error?: string }> => {
    try {
        const headers = options.sessionToken ? { Authorization: `Bearer ${options.sessionToken}` } : await getAuthHeaders();
        const query = options.query ? `?${new URLSearchParams(options.query).toString()}` : '';
        const response = await fetch(`${API_BASE}${path}${query}`, {
            method: options.method || 'GET',
            ...(options.signal ? { signal: options.signal } : {}),
            headers: { 'Content-Type': 'application/json', ...headers },
            body: options.body ? JSON.stringify(options.body) : undefined,
        });
        const data = await response.json().catch(() => null);
        return { ok: response.ok, status: response.status, data, error: data?.error };
    } catch (error) {
        return { ok: false, status: 0, data: null, error: (error as Error)?.message || 'Network error' };
    }
};

// The premium admin API is a dedicated endpoint; keep a direct helper here to
// avoid mixing action spaces with the legacy admin RPC whitelist.
export const premiumAdminAction = async <T = any>(
    action: string,
    args: Record<string, unknown> = {},
    endpoint: 'admin' | 'posts' | 'signal-lab' = 'admin'
): Promise<{ ok: boolean; data: T | null; error?: string }> => {
    try {
        const token = sessionStorage.getItem('admin_session_token');
        const response = await fetch(`${API_BASE}/${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ action, args }),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok) return { ok: false, data, error: data?.error || 'Admin request failed' };
        return { ok: true, data };
    } catch (error) {
        return { ok: false, data: null, error: (error as Error)?.message || 'Network error' };
    }
};

export type TPremiumMe = {
    profile: { id: string; email: string; display_name?: string; status: string; rejection_reason?: string; created_at: string };
    email_confirmed: boolean;
    subscription: {
        id: string;
        plan_name: string;
        starts_at: string;
        expires_at: string;
        status: string;
        source: string;
    } | null;
    subscription_history: Array<{ id: string; plan_name: string; starts_at: string; expires_at: string; status: string }>;
    trading: { enabled: boolean; paused?: boolean; permission: { enabled: boolean; updated_at: string } | null };
    payment_claims: Array<{ id: string; method: string; reference?: string; status: string; claimed_at: string; reviewed_at?: string; reject_reason?: string }>;
    code_redeemed: boolean;
    access_revoked?: boolean;
    deriv_identity_suspended?: boolean;
    membership_expired?: boolean;
    access: 'granted' | 'restricted';
    server_time: string;
};

export type TPublishedStrategy = { id: number; title: string; content: string };

export const fetchPublishedStrategies = async () => {
    const response = await fetch(`${API_BASE}/config?view=strategies`);
    if (!response.ok) throw new Error('Could not load strategies.');
    const payload: { strategies: TPublishedStrategy[] } = await response.json();
    return payload.strategies;
};

export const fetchPremiumMe = (sessionToken?: string) => premiumRequest<TPremiumMe>('/me', { sessionToken });
export const fetchPremiumPurchasePermission = () => {
    const loginid = localStorage.getItem(premiumDerivKey('active_loginid'));
    const token = localStorage.getItem(premiumDerivKey('authToken'));
    if (!loginid || !isVerifiedPremiumDerivAccount(token, loginid)) {
        return Promise.resolve({ ok: false, status: 403, data: null });
    }
    return premiumRequest<{ trading_enabled: true }>('/me', { query: { view: 'trade_permission', loginid } });
};

export const submitPaymentClaim = (body: { method: string; reference?: string; note?: string }) =>
    premiumRequest('/claim', { method: 'POST', body });

export const redeemAccessCode = (code: string) => premiumRequest('/redeem', { method: 'POST', body: { code } });

export const signOutPremium = () => supabase.auth.signOut();

export const verifyPremiumDerivSession = (token: string) =>
    premiumRequest<{ matched: true; account_ids: string[] }>('/me', {
        method: 'POST',
        body: { action: 'verify_deriv_identity', deriv_token: token },
    });

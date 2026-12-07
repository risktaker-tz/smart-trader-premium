import { getDerivRedirectUri, getOAuthClientId } from '@/utils/deriv-oauth';
import { premiumRequest } from '@/utils/premium/api';

export const MEMBER_RELINK_STORAGE_KEY = 'premium_member_relink_pkce';
export const DERIV_RELINK_STATE_PREFIX = 'prchg_';

export const startMemberRelink = async () => {
    const response = await premiumRequest<{ state: string; verifier: string }>('/me', {
        method: 'POST',
        body: { action: 'start_deriv_change' },
    });
    if (!response.ok || !response.data) throw new Error(response.error || 'Could not start Deriv verification.');
    const { state, verifier } = response.data;
    if (!/^prchg_[A-Za-z0-9_-]{43}$/.test(state) || !/^[A-Za-z0-9_-]{64}$/.test(verifier)) {
        throw new Error('Could not start Deriv verification.');
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    const challenge = btoa(String.fromCharCode(...digest))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    sessionStorage.setItem(MEMBER_RELINK_STORAGE_KEY, JSON.stringify({ state, verifier }));
    const url = new URL('https://auth.deriv.com/oauth2/auth');
    url.search = new URLSearchParams({
        response_type: 'code',
        client_id: getOAuthClientId(),
        redirect_uri: getDerivRedirectUri(),
        scope: 'trade',
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
    }).toString();
    window.location.assign(url.toString());
};

export const completeMemberRelink = async (params: URLSearchParams) => {
    const stored = sessionStorage.getItem(MEMBER_RELINK_STORAGE_KEY);
    sessionStorage.removeItem(MEMBER_RELINK_STORAGE_KEY);
    const { state, verifier } = JSON.parse(stored || '{}');
    const code = params.get('code');
    if (!code || !state || !verifier || params.get('error') || params.get('state') !== state) {
        throw new Error('Account verification was canceled or expired. You can retry from the Members Area.');
    }
    const result = await premiumRequest<{ verified_for_review?: boolean }>('/deriv-token', {
        method: 'POST',
        body: {
            code,
            code_verifier: verifier,
            redirect_uri: getDerivRedirectUri(),
            client_id: getOAuthClientId(),
            member_relink: true,
            change_state: state,
        },
    });
    if (!result.ok || result.data?.verified_for_review !== true) {
        throw new Error('Could not verify this Deriv account for review. You can retry from the Members Area.');
    }
};

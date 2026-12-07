import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import brandConfig from '../../../../../brand.config.json';
import { normalizeDerivOAuthScopes } from '@/utils/deriv-oauth';

const production_domains = ['dbot.deriv.com', 'dbot.deriv.be', 'dbot.deriv.me'];

export const getCurrentProductionDomain = () =>
    production_domains.find(domain => window.location.hostname === domain);

export const isProduction = () => {
    const all_domains = production_domains.map(domain => `(www\\.)?${domain.replace('.', '\\.')}`);
    return new RegExp(`^(${all_domains.join('|')})$`, 'i').test(window.location.hostname);
};

export const isTestLink = () => {
    return (
        window.location.origin?.includes('.binary.sx') ||
        window.location.origin?.includes('bot-65f.pages.dev')
    );
};

export const isLocal = () => /localhost(:\d+)?$/i.test(window.location.hostname);

const getDefaultServerURL = () => {
    // Kept as a host for the explicit legacy fallback path.
    // The new Deriv v1 client uses DERIV_PUBLIC_WS_URL instead.
    return 'ws.derivws.com';
};

export const getDefaultAppIdAndUrl = () => {
    const server_url = getDefaultServerURL();
    const app_id = getAppId();

    return { app_id, server_url };
};

/**
 * Get the app_id from localStorage (set by main.tsx on page load from Supabase database)
 * 
 * Fallback chain:
 * 1. Supabase database (fetched by main.tsx on page load, stored in localStorage)
 * 2. Existing localStorage value (if Supabase is down)
 * 
 * Note: The app_id is fetched from Supabase in main.tsx BEFORE the React app renders,
 * and stored in localStorage. This ensures it's always available synchronously.
 */
export const getAppId = () => {
    // Read from localStorage (populated from Supabase database on page load)
    return window.localStorage.getItem(premiumDerivKey('config.app_id')) || '33Iv4avyjrjcCHpv0zWZi';
};

export const getSocketURL = () => {
    const local_storage_server_url = window.localStorage.getItem(premiumDerivKey('config.server_url'));

    if (local_storage_server_url) {
        return local_storage_server_url;
    }

    const server_url = getDefaultServerURL();

    return server_url;
};

export const checkAndSetEndpointFromUrl = () => {
    if (isTestLink()) {
        const url_params = new URLSearchParams(location.search.slice(1));

        if (url_params.has('qa_server') && url_params.has('app_id')) {
            const qa_server = url_params.get('qa_server') || '';
            const app_id = url_params.get('app_id') || '';

            url_params.delete('qa_server');
            url_params.delete('app_id');

            if (/^(^(www\.)?qa[0-9]{1,4}\.deriv.dev|(.*)\.derivws\.com)$/.test(qa_server) && /^[0-9]+$/.test(app_id)) {
                localStorage.setItem(premiumDerivKey('config.app_id'), app_id);
                localStorage.setItem(premiumDerivKey('config.server_url'), qa_server.replace(/"/g, ''));
            }

            const params = url_params.toString();
            const hash = location.hash;

            location.href = `${location.protocol}//${location.hostname}${location.pathname}${
                params ? `?${params}` : ''
            }${hash || ''}`;

            return true;
        }
    }

    return false;
};

export const getDebugServiceWorker = () => {
    const debug_service_worker_flag = window.localStorage.getItem('debug_service_worker');
    if (debug_service_worker_flag) return !!parseInt(debug_service_worker_flag);

    return false;
};

export const generateOAuthURL = () => {
    const app_id = getAppId();
    const redirect_uri = `${window.location.origin}/callback`;
    const scope = normalizeDerivOAuthScopes(window.localStorage.getItem(premiumDerivKey('config.oauth_scopes')));
    return `https://auth.deriv.com/oauth2/auth?response_type=code&client_id=${app_id}&redirect_uri=${encodeURIComponent(
        redirect_uri
    )}&scope=${encodeURIComponent(scope)}`;
};

export const generateSignupURL = () => {
    try {
        const app_id = getAppId();
        // Use brand config for signup URLs
        const hostname = brandConfig?.brand_hostname;

        if (hostname) {
            return `https://${hostname}/oauth2/authorize?app_id=${app_id}`;
        }
    } catch (error) {
        console.error('Error accessing brand config:', error);
    }

    // Fallback to OAuth URL
    return generateOAuthURL();
};

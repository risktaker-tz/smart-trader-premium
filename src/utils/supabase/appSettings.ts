import { adminRpc } from './adminApi';
import { supabase } from './client';

export type TAppSetting = {
    key: string;
    value: string;
    description?: string;
    updated_at?: string;
};

export const DEFAULT_APP_SETTINGS = {
    app_id: process.env.APP_ID || '3558zVCzEQFe4ptsXiUHR',
    app_name: 'Smart Traders Premium',
    app_markup_percentage: '0',
    redirect_url:
        typeof window !== 'undefined'
            ? `${window.location.origin}${process.env.PREMIUM_BASE_PATH || '/premium'}/callback`
            : 'https://dsmarttraders.com/premium/callback',
    affiliate_link: 'https://track.deriv.com/_lrL8kwhR7KH1hit6RV3zsGNd7ZgqdRLk/1/',
    oauth_scopes: 'trade payment',
    support_contact: '',
    community_whatsapp_link: 'https://chat.whatsapp.com/K8hf56D3cHXK17BlyxUJaI',
    public_site_url: 'https://dsmarttraders.com',
    risk_disclaimer: 'Trading involves risk. Use bots responsibly and only trade with funds you can afford to lose.',
    signup_cta_text: 'Create Deriv account',
    signup_new_tab: 'true',
    free_bots_enabled: 'true',
    payment_agents_enabled: 'true',
    mobile_services_enabled: 'true',
    ai_bot_enabled: 'true',
    community_modal_enabled: 'true',
    apk_download_prompt_enabled: 'true',
    theme_selector_enabled: 'true',
    competition_feature_enabled: 'false',
    competition_public_summary:
        '{"feature_enabled":false,"status":"disabled","title":"Trading Competition","description":"Competitions are currently closed.","prizes":[]}',
    default_theme_preset: 'default-light',
    featured_theme_presets: 'default-light,default-dark,clean-deriv-red,black-red-elite',
    admin_session_timeout_minutes: '720',
    maintenance_mode: 'false',
    readonly_mode: 'false',
    admin_guides_json: '[]',
};

/**
 * Fetch a single app setting by key
 */
export const getAppSetting = async (key: string): Promise<string | null> => {
    try {
        const { data, error } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle();

        if (error) return null;

        return data?.value || null;
    } catch {
        return null;
    }
};

export const getAppSettingsByKeys = async (keys: readonly string[]): Promise<Record<string, string>> => {
    try {
        const { data, error } = await supabase
            .from('app_settings')
            .select('key,value')
            .in('key', [...keys]);

        if (error) return {};

        return (data || []).reduce<Record<string, string>>((settings, item) => {
            if (item.key) settings[item.key] = item.value || '';
            return settings;
        }, {});
    } catch {
        return {};
    }
};

/**
 * Fetch all app settings
 */
export const getAllAppSettings = async (): Promise<TAppSetting[]> => {
    try {
        const { data, error } = await adminRpc<TAppSetting[]>('admin_get_app_settings');

        if (error) throw error;

        return data || [];
    } catch (error) {
        console.error('Failed to fetch all app settings:', error);
        throw error instanceof Error ? error : new Error('Failed to fetch protected app settings.');
    }
};

export const APP_SETTINGS_CHANGED_EVENT = 'smartTradersAppSettingsChanged';
const APP_SETTINGS_REVISION_KEY = 'smartTradersAppSettingsRevision';

export const notifyAppSettingsChanged = (key: string): void => {
    if (typeof window === 'undefined') return;

    window.dispatchEvent(new CustomEvent(APP_SETTINGS_CHANGED_EVENT, { detail: { key } }));
    try {
        window.localStorage.setItem(APP_SETTINGS_REVISION_KEY, JSON.stringify({ key, timestamp: Date.now() }));
    } catch {
        // The same-page event above remains available when browser storage is restricted.
    }
};

if (typeof window !== 'undefined') {
    window.addEventListener('storage', event => {
        if (event.key !== APP_SETTINGS_REVISION_KEY || !event.newValue) return;
        try {
            const payload = JSON.parse(event.newValue);
            invalidateAppSettingsCache(payload.key);
            window.dispatchEvent(new CustomEvent(APP_SETTINGS_CHANGED_EVENT, { detail: { key: payload.key } }));
        } catch {
            invalidateAppSettingsCache();
            window.dispatchEvent(new CustomEvent(APP_SETTINGS_CHANGED_EVENT));
        }
    });
}

/**
 * Update an app setting value
 */
export const updateAppSetting = async (key: string, value: string): Promise<boolean> => {
    return upsertAppSetting(key, value);
};

/**
 * Create or update an app setting (upsert)
 */
export const upsertAppSetting = async (key: string, value: string, description?: string): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_upsert_app_setting', {
            p_key: key,
            p_value: value,
            p_description: description || null,
        });

        if (error) {
            console.error(`Error upserting app setting "${key}":`, error);
            return false;
        }

        const success = data === true;
        if (success) {
            if (key === 'app_id') cachedAppId = null;
            if (key === 'affiliate_link') cachedAffiliateLink = null;
            notifyAppSettingsChanged(key);
        }

        return success;
    } catch (error) {
        console.error(`Failed to upsert app setting "${key}":`, error);
        return false;
    }
};

// Cached values to avoid repeated database calls
let cachedAppId: string | null = null;
let cachedAffiliateLink: string | null = null;

const invalidateAppSettingsCache = (key?: string): void => {
    if (!key || key === 'app_id') cachedAppId = null;
    if (!key || key === 'affiliate_link') cachedAffiliateLink = null;
};

/**
 * Get the app_id from database with caching
 * Falls back to localStorage or env var if database fails
 */
export const getAppIdFromDatabase = async (): Promise<string | null> => {
    // Return cached value if available
    if (cachedAppId) {
        return cachedAppId;
    }

    try {
        const dbAppId = await getAppSetting('app_id');
        if (dbAppId) {
            cachedAppId = dbAppId;
            return dbAppId;
        }
    } catch {
        // Public clients may not have direct read access; fallbacks keep login functional.
    }

    // Fallback chain: localStorage -> env var
    const localStorageAppId = window.localStorage.getItem('config.app_id');
    if (localStorageAppId) {
        return localStorageAppId;
    }

    return process.env.APP_ID || DEFAULT_APP_SETTINGS.app_id;
};

/**
 * Get the affiliate link from database with caching
 */
export const getAffiliateLinkFromDatabase = async (): Promise<string | null> => {
    // Return cached value if available
    if (cachedAffiliateLink) {
        return cachedAffiliateLink;
    }

    try {
        const dbAffiliateLink = await getAppSetting('affiliate_link');
        if (dbAffiliateLink) {
            cachedAffiliateLink = dbAffiliateLink;
            return dbAffiliateLink;
        }
    } catch {
        // Public clients may not have direct read access; fallbacks keep signup functional.
    }

    // Fallback to hardcoded value
    return DEFAULT_APP_SETTINGS.affiliate_link;
};

/**
 * Clear the cached values (useful after admin updates)
 */
export const clearAppSettingsCache = (): void => {
    invalidateAppSettingsCache();
};

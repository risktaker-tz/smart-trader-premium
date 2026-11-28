import './utils/browser-compat';
import { configure } from 'mobx';
import ReactDOM from 'react-dom/client';
import { AuthWrapper } from './app/AuthWrapper';
import { installChunkRecovery } from './utils/chunk-recovery';
import { performVersionCheck } from './utils/version-check';
import { DEFAULT_APP_SETTINGS, getAppSetting } from './utils/supabase/appSettings';
import { normalizeDerivOAuthScopes } from './utils/deriv-oauth';
import './styles/index.scss';

// Configure MobX to handle multiple instances in production builds
configure({ isolateGlobalState: true });

installChunkRecovery();

// Perform version check FIRST - before any other operations
performVersionCheck();

// Register Service Worker for PWA
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register(`${process.env.PREMIUM_BASE_PATH || '/premium'}/service-worker.js`).catch(() => {
            // Service Worker registration failed silently
        });
    });
}

// Global PWA install prompt handler
// Store the deferred prompt globally so it can be accessed by components
declare global {
    interface Window {
        deferredPrompt?: any;
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', (e: Event) => {
        e.preventDefault();
        window.deferredPrompt = e;
        // Also store in sessionStorage as backup
        sessionStorage.setItem('deferredPrompt', 'true');
    });

    window.addEventListener('appinstalled', () => {
        window.deferredPrompt = null;
        sessionStorage.removeItem('deferredPrompt');
    });
}

const APP_SETTINGS_TIMEOUT_MS = 2500;

const withTimeout = <T,>(promise: Promise<T>, timeout_ms: number): Promise<T | null> =>
    Promise.race([
        promise,
        new Promise<null>(resolve => {
            window.setTimeout(() => resolve(null), timeout_ms);
        }),
    ]);

const ensureDefaultAppSettings = () => {
    if (!localStorage.getItem('config.app_id')) {
        localStorage.setItem('config.app_id', DEFAULT_APP_SETTINGS.app_id);
    }
    localStorage.removeItem('config.legacy_app_id');
    if (!localStorage.getItem('config.redirect_url')) {
        localStorage.setItem('config.redirect_url', DEFAULT_APP_SETTINGS.redirect_url);
    }
    if (!localStorage.getItem('config.oauth_scopes')) {
        localStorage.setItem('config.oauth_scopes', DEFAULT_APP_SETTINGS.oauth_scopes);
    } else {
        localStorage.setItem('config.oauth_scopes', normalizeDerivOAuthScopes(localStorage.getItem('config.oauth_scopes')));
    }
};

/**
 * Initialize app settings from Supabase database without blocking the app shell forever.
 *
 * Fallback chain:
 * 1. Existing localStorage values or built-in defaults are installed synchronously.
 * 2. Supabase settings are fetched with a short timeout.
 * 3. If Supabase is slow/unavailable, the app still renders and login remains usable.
 */
const initializeAppSettings = async () => {
    ensureDefaultAppSettings();

    const currentLocalStorageAppId = localStorage.getItem('config.app_id');
    const currentLocalStorageRedirectUrl = localStorage.getItem('config.redirect_url');
    const currentLocalStorageOauthScopes = localStorage.getItem('config.oauth_scopes');
    
    try {
        // Fetch Deriv OAuth settings from Supabase database.
        const settings = await withTimeout(
            Promise.all([
                getAppSetting('app_id'),
                getAppSetting('redirect_url'),
                getAppSetting('oauth_scopes'),
            ]),
            APP_SETTINGS_TIMEOUT_MS
        );

        if (!settings) return;

        const [dbAppId, dbRedirectUrl, dbOauthScopes] = settings;
        
        const appId = dbAppId || currentLocalStorageAppId || DEFAULT_APP_SETTINGS.app_id;
        const redirectUrl = dbRedirectUrl || currentLocalStorageRedirectUrl || DEFAULT_APP_SETTINGS.redirect_url;
        const oauthScopes = normalizeDerivOAuthScopes(
            dbOauthScopes || currentLocalStorageOauthScopes || DEFAULT_APP_SETTINGS.oauth_scopes
        );

        if (appId) {
            // Only update localStorage if the value is different (avoid unnecessary writes)
            if (appId !== currentLocalStorageAppId) {
                localStorage.setItem('config.app_id', appId);
            }
        }
        if (redirectUrl && redirectUrl !== currentLocalStorageRedirectUrl) {
            localStorage.setItem('config.redirect_url', redirectUrl);
        }
        if (oauthScopes && oauthScopes !== currentLocalStorageOauthScopes) {
            localStorage.setItem('config.oauth_scopes', oauthScopes);
        }
        // If dbAppId is null/empty, keep existing localStorage value (don't clear it)
    } catch (error) {
        console.error('Failed to fetch app_id from Supabase:', error);
        // Supabase is down - use existing localStorage value as fallback
    }
};

const renderApp = () => {
    ReactDOM.createRoot(document.getElementById('root')!).render(<AuthWrapper />);
};

// Render with safe defaults first, then let remote settings update without blanking the app.
ensureDefaultAppSettings();
renderApp();
initializeAppSettings();

import { BOT_VERSION_CONFIG } from '@/constants/bot-version';
import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';

const VERSION_KEY = premiumDerivKey(BOT_VERSION_CONFIG.STORAGE_KEY);
const CACHE_PREFIX = 'premium.cache.';

/**
 * Main and Premium share an origin. Unscoped browser data and cookies may
 * belong to Main, so version changes only retire explicitly owned caches.
 * Never touch auth, OAuth state, or either app's session cookies here.
 */
export const performVersionCheck = (): void => {
    try {
        const requiredVersion = String(BOT_VERSION_CONFIG.REQUIRED_VERSION);
        if (localStorage.getItem(VERSION_KEY) === requiredVersion) return;
        const staleKeys: string[] = [];
        for (let index = 0; index < localStorage.length; index++) {
            const key = localStorage.key(index);
            if (key?.startsWith(CACHE_PREFIX)) staleKeys.push(key);
        }
        staleKeys.forEach(key => localStorage.removeItem(key));
        localStorage.setItem(VERSION_KEY, requiredVersion);
    } catch (error) {
        console.error('Error clearing Premium version cache:', error);
    }
};

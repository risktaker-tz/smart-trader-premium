import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
/**
 * Generate URL with redirect parameter back to current page and account_type if available
 * @param baseUrl - The base URL to add parameters to
 * @returns URL with redirect parameter to current page and account_type parameter (excluding query params)
 */
export const generateUrlWithRedirect = (baseUrl: string): string => {
    try {
        // Use origin + pathname to exclude query parameters
        const currentUrl = window.location.origin + window.location.pathname;
        const url = new URL(baseUrl);

        // Always add redirect parameter
        url.searchParams.set('redirect', currentUrl);

        // Derive account_type from the active account's is_virtual property
        // This ensures correct account type even after account switching
        const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
        if (activeLoginid) {
            // Check if the active account is virtual by checking the loginid prefix
            // Virtual accounts start with 'VRT' or 'VR', real accounts start with 'CR', 'MF', etc.
            const isVirtual = activeLoginid.startsWith('VRT') || activeLoginid.startsWith('VR');
            const accountType = isVirtual ? 'demo' : 'real';
            url.searchParams.set('account_type', accountType);
        }

        return url.toString();
    } catch (error) {
        console.error('Error generating URL with redirect:', error);
        // Fallback to base URL
        return baseUrl;
    }
};

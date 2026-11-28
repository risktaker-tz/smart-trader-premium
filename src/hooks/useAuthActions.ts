import { useCallback, useEffect, useState } from 'react';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { APP_SETTINGS_CHANGED_EVENT, getAffiliateLinkFromDatabase, getAppSetting } from '@/utils/supabase/appSettings';

// Default fallback affiliate link
const DEFAULT_AFFILIATE_LINK = 'https://track.deriv.com/_lrL8kwhR7KH1hit6RV3zsGNd7ZgqdRLk/1/';

/**
 * Hook that provides login and signup functions matching the dashboard header behavior
 * Uses the exact same implementation as the header component
 */
export const useAuthActions = () => {
    const [affiliateLink, setAffiliateLink] = useState<string>(DEFAULT_AFFILIATE_LINK);
    const [openSignupInNewTab, setOpenSignupInNewTab] = useState(true);

    // Fetch affiliate link from database on mount
    useEffect(() => {
        const fetchLink = async () => {
            try {
                const link = await getAffiliateLinkFromDatabase();
                if (link) {
                    setAffiliateLink(link);
                }
                const signupNewTab = await getAppSetting('signup_new_tab');
                setOpenSignupInNewTab(signupNewTab !== 'false');
            } catch (error) {
                console.error('Failed to fetch affiliate link:', error);
            }
        };
        void fetchLink();
        window.addEventListener(APP_SETTINGS_CHANGED_EVENT, fetchLink);
        return () => window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, fetchLink);
    }, []);

    const handleLogin = useCallback(async () => {
        try {
            const oauthUrl = await generateDerivOAuthUrl();
            window.location.replace(oauthUrl);
        } catch (error) {
            console.error('Login redirection failed:', error);
        }
    }, []);

    const handleSignUp = useCallback(async () => {
        const reservedTab = openSignupInNewTab ? window.open('', '_blank') : null;
        const latestAffiliateLink = (await getAffiliateLinkFromDatabase()) || affiliateLink;
        const latestSignupNewTab = await getAppSetting('signup_new_tab');
        const shouldOpenNewTab = latestSignupNewTab === null ? openSignupInNewTab : latestSignupNewTab !== 'false';

        if (shouldOpenNewTab) {
            if (reservedTab) {
                reservedTab.opener = null;
                reservedTab.location.href = latestAffiliateLink;
            } else {
                window.location.href = latestAffiliateLink;
            }
        } else {
            reservedTab?.close();
            window.location.href = latestAffiliateLink;
        }
    }, [affiliateLink, openSignupInNewTab]);

    return { handleLogin, handleSignUp };
};

import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_SETTINGS_CHANGED_EVENT, getAffiliateLinkFromDatabase, getAppSetting } from '@/utils/supabase/appSettings';

export const useDerivSignup = () => {
    const [openSignupInNewTab, setOpenSignupInNewTab] = useState(true);
    const [signupUnavailable, setSignupUnavailable] = useState(false);
    const [signupPending, setSignupPending] = useState(false);
    const pending = useRef(false);

    useEffect(() => {
        let active = true;
        const updateTabPreference = async () => {
            const signupNewTab = await getAppSetting('signup_new_tab');
            if (active) setOpenSignupInNewTab(signupNewTab !== 'false');
        };
        void updateTabPreference();
        window.addEventListener(APP_SETTINGS_CHANGED_EVENT, updateTabPreference);
        return () => {
            active = false;
            window.removeEventListener(APP_SETTINGS_CHANGED_EVENT, updateTabPreference);
        };
    }, []);

    const handleSignUp = useCallback(async () => {
        if (pending.current) return;
        pending.current = true;
        setSignupPending(true);
        setSignupUnavailable(false);

        let reservedTab: Window | null = null;
        let preferenceTimeout: ReturnType<typeof setTimeout> | undefined;
        try {
            // Reserve synchronously to preserve the browser's popup permission.
            reservedTab = openSignupInNewTab ? window.open('', '_blank') : null;
            if (reservedTab) reservedTab.opener = null;

            // The optional tab preference must not hold the signup destination
            // open indefinitely. Only presentation can reuse the current value.
            const tabPreference = Promise.race([
                getAppSetting('signup_new_tab').catch(() => null),
                new Promise<null>(resolve => { preferenceTimeout = setTimeout(() => resolve(null), 750); }),
            ]);
            const [latestAffiliateLink, latestSignupNewTab] = await Promise.all([
                getAffiliateLinkFromDatabase(),
                tabPreference,
            ]);

            if (!latestAffiliateLink) {
                reservedTab?.close();
                setSignupUnavailable(true);
                return;
            }

            const shouldOpenNewTab = latestSignupNewTab === null ? openSignupInNewTab : latestSignupNewTab !== 'false';
            if (shouldOpenNewTab && reservedTab) {
                if (!reservedTab.closed) reservedTab.location.href = latestAffiliateLink;
            } else {
                reservedTab?.close();
                window.location.href = latestAffiliateLink;
            }
        } catch {
            reservedTab?.close();
            setSignupUnavailable(true);
        } finally {
            clearTimeout(preferenceTimeout);
            pending.current = false;
            setSignupPending(false);
        }
    }, [openSignupInNewTab]);

    return { handleSignUp, signupPending, signupUnavailable };
};

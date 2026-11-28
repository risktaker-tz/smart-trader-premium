import { useEffect, useState } from 'react';
import { DEFAULT_APP_SETTINGS, getAppSettingsByKeys } from '@/utils/supabase/appSettings';

export type TPublicFeatureFlags = {
    ai_bot_enabled: boolean;
    apk_download_prompt_enabled: boolean;
    community_modal_enabled: boolean;
    free_bots_enabled: boolean;
    payment_agents_enabled: boolean;
    mobile_services_enabled: boolean;
    competition_feature_enabled: boolean;
    theme_selector_enabled: boolean;
};

const PUBLIC_FEATURE_KEYS = [
    'ai_bot_enabled',
    'apk_download_prompt_enabled',
    'community_modal_enabled',
    'free_bots_enabled',
    'payment_agents_enabled',
    'mobile_services_enabled',
    'competition_feature_enabled',
    'theme_selector_enabled',
] as const;

const toBoolean = (value?: string | null) => value !== 'false';

const getDefaultFlags = (): TPublicFeatureFlags => ({
    ai_bot_enabled: toBoolean(DEFAULT_APP_SETTINGS.ai_bot_enabled),
    apk_download_prompt_enabled: toBoolean(DEFAULT_APP_SETTINGS.apk_download_prompt_enabled),
    community_modal_enabled: toBoolean(DEFAULT_APP_SETTINGS.community_modal_enabled),
    free_bots_enabled: toBoolean(DEFAULT_APP_SETTINGS.free_bots_enabled),
    payment_agents_enabled: toBoolean(DEFAULT_APP_SETTINGS.payment_agents_enabled),
    mobile_services_enabled: toBoolean(DEFAULT_APP_SETTINGS.mobile_services_enabled),
    competition_feature_enabled: DEFAULT_APP_SETTINGS.competition_feature_enabled === 'true',
    theme_selector_enabled: toBoolean(DEFAULT_APP_SETTINGS.theme_selector_enabled),
});

const usePublicFeatureFlags = () => {
    const [flags, setFlags] = useState<TPublicFeatureFlags>(getDefaultFlags);
    const [isLoaded, setIsLoaded] = useState(false);

    useEffect(() => {
        let isMounted = true;

        const loadPublicFlags = async () => {
            const nextFlags = getDefaultFlags();
            const settings = await getAppSettingsByKeys(PUBLIC_FEATURE_KEYS);

            PUBLIC_FEATURE_KEYS.forEach(key => {
                nextFlags[key] =
                    key === 'competition_feature_enabled'
                        ? (settings[key] ?? DEFAULT_APP_SETTINGS[key]) === 'true'
                        : toBoolean(settings[key] ?? DEFAULT_APP_SETTINGS[key]);
            });

            if (isMounted) {
                setFlags(nextFlags);
                setIsLoaded(true);
            }
        };

        loadPublicFlags().catch(() => {
            if (isMounted) setIsLoaded(true);
        });

        return () => {
            isMounted = false;
        };
    }, []);

    return { flags, isLoaded };
};

export default usePublicFeatureFlags;

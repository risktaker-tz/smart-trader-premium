import { ComponentProps, useEffect, useMemo, useState } from 'react';
import Button from '@/components/shared_ui/button';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { LANGUAGES } from '@/utils/languages';
import { useTranslations } from '@deriv-com/translations';
import { Text, useDevice } from '@deriv-com/ui';

type BeforeInstallPromptEvent = Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

type TMenuHeader = {
    hideLanguageSetting: boolean;
    openLanguageSetting: ComponentProps<'button'>['onClick'];
};

const MenuHeader = ({ hideLanguageSetting, openLanguageSetting }: TMenuHeader) => {
    const { currentLang, localize } = useTranslations();
    const { isDesktop } = useDevice();
    const { flags } = usePublicFeatureFlags();
    const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
    const [isInstallable, setIsInstallable] = useState(false);
    const [isInstalled, setIsInstalled] = useState(false);

    const countryIcon = useMemo(
        () => LANGUAGES.find(({ code }) => code === currentLang)?.placeholderIconInMobile,
        [currentLang]
    );

    useEffect(() => {
        // Check if app is already installed
        const checkIfInstalled = () => {
            if (window.matchMedia('(display-mode: standalone)').matches || 
                (window.navigator as any).standalone === true) {
                setIsInstalled(true);
                setIsInstallable(false);
                return true;
            }
            return false;
        };

        // Check if app is installed on mount
        if (checkIfInstalled()) {
            return;
        }

        // The browser prompt is the source of truth for installability.
        const checkInstallability = () => {
            const prompt = (window as any).deferredPrompt as BeforeInstallPromptEvent | undefined;

            if (prompt && !checkIfInstalled()) {
                setIsInstallable(true);
                setDeferredPrompt(prompt);
            } else {
                setIsInstallable(false);
            }
        };

        // Check on mount
        checkInstallability();

        // Listen for beforeinstallprompt event to store it for later use
        const handleBeforeInstallPrompt = (e: Event) => {
            e.preventDefault();
            const promptEvent = e as BeforeInstallPromptEvent;
            // Store globally (already stored in main.tsx, but ensure it's here too)
            (window as any).deferredPrompt = promptEvent;
            setDeferredPrompt(promptEvent);
            setIsInstallable(true);
            sessionStorage.setItem('deferredPrompt', 'true');
        };

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

        // Check if app was installed after page load
        const handleAppInstalled = () => {
            setIsInstalled(true);
            setIsInstallable(false);
            setDeferredPrompt(null);
            if ((window as any).deferredPrompt) {
                (window as any).deferredPrompt = null;
            }
            sessionStorage.removeItem('deferredPrompt');
        };

        window.addEventListener('appinstalled', handleAppInstalled);

        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleAppInstalled);
        };
    }, []);

    const handleInstallClick = async () => {
        // Get the deferred prompt - check window object first (captured globally in main.tsx)
        const prompt = (window as any).deferredPrompt || deferredPrompt;
        
        if (!prompt) {
            setIsInstallable(false);
            return;
        }

        try {
            await prompt.prompt();
            const { outcome } = await prompt.userChoice;

            if (outcome === 'accepted') {
                setIsInstalled(true);
            }
        } finally {
            // A browser install prompt is single-use, including after dismissal.
            setIsInstallable(false);
            setDeferredPrompt(null);
            (window as any).deferredPrompt = null;
            sessionStorage.removeItem('deferredPrompt');
        }
    };

    return (
        <div className='mobile-menu__header'>
            <Text size={isDesktop ? 'md' : 'lg'} weight='bold'>
                {localize('Menu')}
            </Text>

            <div className='mobile-menu__header__actions'>
                {flags.apk_download_prompt_enabled && isInstallable && !isInstalled && (
                    <Button
                        className='mobile-menu__header__install-btn'
                        text='Install App'
                        small
                        green
                        onClick={handleInstallClick}
                    />
                )}
                {/* Debug: Uncomment to see install state */}
                {/* {process.env.NODE_ENV === 'development' && (
                    <Text size='xs' color='general'>
                        Install: {isInstallable ? 'yes' : 'no'}, 
                        Installed: {isInstalled ? 'yes' : 'no'}, 
                        Prompt: {(window as any).deferredPrompt ? 'yes' : 'no'}
                    </Text>
                )} */}

                {!hideLanguageSetting && (
                    <button className='mobile-menu__header__language items-center' onClick={openLanguageSetting}>
                        {countryIcon}
                        <Text className='ml-[0.4rem]' size={isDesktop ? 'xs' : 'sm'} weight='bold'>
                            {currentLang}
                        </Text>
                    </button>
                )}
            </div>
        </div>
    );
};

export default MenuHeader;

import { useEffect, useState } from 'react';
import Button from '@/components/shared_ui/button';

const startMarker = 'premium-launcher';
const contextKey = 'smart-traders-premium:launcher';

const isStandalone = () => Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone);

const isInstalledPremium = () => {
    if (!isStandalone()) return false;
    const fromPremiumLauncher = new URLSearchParams(window.location.search).get('source') === startMarker;
    try {
        if (fromPremiumLauncher) window.sessionStorage.setItem(contextKey, '1');
        return fromPremiumLauncher || window.sessionStorage.getItem(contextKey) === '1';
    } catch {
        return fromPremiumLauncher;
    }
};

type NativeInstallPrompt = {
    prompt: () => Promise<unknown>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export default function PremiumInstallAction() {
    const [hasPrompt, setHasPrompt] = useState(() => Boolean(window.deferredPrompt));
    const [installedPremium, setInstalledPremium] = useState(isInstalledPremium);

    useEffect(() => {
        const sync = () => setHasPrompt(Boolean(window.deferredPrompt));
        const installed = () => {
            setInstalledPremium(true);
            setHasPrompt(false);
        };
        sync();
        window.addEventListener('premium:install-change', sync);
        window.addEventListener('appinstalled', installed);
        return () => {
            window.removeEventListener('premium:install-change', sync);
            window.removeEventListener('appinstalled', installed);
        };
    }, []);

    const install = async () => {
        const prompt = window.deferredPrompt as NativeInstallPrompt | null | undefined;
        // A browser prompt is single-use. Without one, match the main menu and show nothing.
        if (!prompt) {
            setHasPrompt(false);
            return;
        }
        window.deferredPrompt = null;
        setHasPrompt(false);
        try {
            await prompt.prompt();
            if ((await prompt.userChoice)?.outcome === 'accepted') setInstalledPremium(true);
        } catch {
            // Browser declined or withdrew an expired prompt. Wait for the browser to offer another.
        }
    };

    if (!hasPrompt || installedPremium) return null;
    return (
        <Button
            className='mobile-menu__header__install-btn'
            text='Install App'
            small
            green
            onClick={() => void install()}
        />
    );
}

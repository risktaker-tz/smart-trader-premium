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

type InstallNavigator = Navigator & {
    install?: () => Promise<unknown>;
    getInstalledRelatedApps?: () => Promise<Array<{ platform: string; id?: string; url?: string }>>;
};

const premiumScope = `${(process.env.PREMIUM_BASE_PATH || '/premium').replace(/\/$/, '')}/`;
const matchesPremium = (app: { platform: string; id?: string; url?: string }) =>
    app.platform === 'webapp' && [app.id, app.url].some(value => {
        if (!value) return false;
        try {
            const url = new URL(value, window.location.origin);
            return url.origin === window.location.origin &&
                (url.pathname === premiumScope || url.pathname === `${premiumScope}manifest.json`);
        } catch {
            return false;
        }
    });

export default function PremiumInstallAction({ marketing = false }: { marketing?: boolean }) {
    const [hasPrompt, setHasPrompt] = useState(() => Boolean(window.deferredPrompt));
    const [installedPremium, setInstalledPremium] = useState(isInstalledPremium);

    const nav = window.navigator as InstallNavigator;
    const canDirectInstall = marketing && typeof nav.install === 'function' && !isStandalone();
    const [checking, setChecking] = useState(() => marketing && typeof nav.getInstalledRelatedApps === 'function');
    const [busy, setBusy] = useState(false);
    const [showHelp, setShowHelp] = useState(false);

    useEffect(() => {
        let active = true;
        if (marketing && typeof nav.getInstalledRelatedApps === 'function') {
            nav.getInstalledRelatedApps()
                .then(apps => { if (active && apps.some(matchesPremium)) setInstalledPremium(true); })
                .catch(() => undefined)
                .finally(() => { if (active) setChecking(false); });
        }
        const sync = () => setHasPrompt(Boolean(window.deferredPrompt));
        const installed = () => {
            setInstalledPremium(true);
            setHasPrompt(false);
        };
        sync();
        window.addEventListener('premium:install-change', sync);
        window.addEventListener('appinstalled', installed);
        return () => {
            active = false;
            window.removeEventListener('premium:install-change', sync);
            window.removeEventListener('appinstalled', installed);
        };
    }, [marketing, nav]);

    const install = async () => {
        if (busy) return;
        const prompt = window.deferredPrompt as NativeInstallPrompt | null | undefined;
        if (prompt) {
            // Clearing the captured event keeps the prompt single-use across all surfaces.
            window.deferredPrompt = null;
            window.dispatchEvent(new Event('premium:install-change'));
            try {
                await prompt.prompt();
                if ((await prompt.userChoice)?.outcome === 'accepted') setInstalledPremium(true);
            } catch {
                if (marketing) setShowHelp(true);
            }
            return;
        }
        if (canDirectInstall && nav.install) {
            setBusy(true);
            try {
                // The current document links the Premium manifest, not the main app's.
                await nav.install();
                setInstalledPremium(true);
            } catch {
                setShowHelp(true);
            } finally {
                setBusy(false);
            }
        }
    };

    if (installedPremium) return null;
    if (marketing) {
        if (checking) return null;
        const canPrompt = hasPrompt || canDirectInstall;
        // Safari does not expose a programmatic install prompt. Do not show
        // a fake native button, or show help inside a standalone window.
        if (!canPrompt && isStandalone()) return null;
        return (
            <div className='mkt-install'>
                {canPrompt && (
                    <button type='button' className='mkt-btn mkt-btn--ghost mkt-install__button'
                        aria-disabled={busy} onClick={() => void install()}>
                        Install App
                    </button>
                )}
                {(!canPrompt || showHelp) && (
                    <details className='mkt-install__help' open={showHelp || undefined}>
                        <summary>Install help</summary>
                        <div className='mkt-install__panel'>
                            <p>Install Smart Traders Premium separately from the main app.</p>
                            <p><strong>Chrome:</strong> Open this page in a regular browser tab. In the browser menu, look for Install page as app, or Add to Home screen on Android.</p>
                            <p><strong>Edge:</strong> In the browser menu, choose Apps, then Install this site as an app.</p>
                            <p><strong>iPhone or iPad:</strong> Open this page in Safari, tap Share, then tap Add to Home Screen.</p>
                            <p>Check that the name is Smart Traders Premium before confirming.</p>
                        </div>
                    </details>
                )}
            </div>
        );
    }
    if (!hasPrompt) return null;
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

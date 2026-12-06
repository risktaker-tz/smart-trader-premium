import { useEffect, useState } from 'react';

const startMarker = 'premium-launcher';
const contextKey = 'smart-traders-premium:launcher';
const premiumUrl = 'https://dsmarttraders.com/premium/';
const chromeUrl = `intent://dsmarttraders.com/premium/#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(premiumUrl)};end`;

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

export default function PremiumInstallAction() {
    const [hasPrompt, setHasPrompt] = useState(() => Boolean(window.deferredPrompt));
    const [installedPremium, setInstalledPremium] = useState(isInstalledPremium);
    const [showHelp, setShowHelp] = useState(false);
    const isAndroid = /Android/i.test(window.navigator.userAgent);

    useEffect(() => {
        const sync = () => {
            setHasPrompt(Boolean(window.deferredPrompt));
            setInstalledPremium(isInstalledPremium());
        };
        const installed = () => { setInstalledPremium(true); setShowHelp(false); };
        sync();
        window.addEventListener('premium:install-change', sync);
        window.addEventListener('appinstalled', installed);
        return () => {
            window.removeEventListener('premium:install-change', sync);
            window.removeEventListener('appinstalled', installed);
        };
    }, []);

    const install = async () => {
        const prompt = window.deferredPrompt;
        if (!prompt) { setShowHelp(value => !value); return; }
        window.deferredPrompt = null;
        setHasPrompt(false);
        setShowHelp(false);
        try { await prompt.prompt(); }
        catch { setShowHelp(true); }
    };

    if (installedPremium || (!hasPrompt && !isAndroid && !showHelp)) return null;
    return (
        <div style={{ marginTop: '1rem' }}>
            <button type='button' className='mkt-btn mkt-btn--ghost' onClick={() => void install()}
                aria-expanded={hasPrompt ? undefined : showHelp}>
                {hasPrompt ? 'Install Smart Traders Premium' : 'How to install Premium'}
            </button>
            {showHelp && <p role='status'>Install Premium from its own page in Chrome: tap ⋮, then Add to Home screen or Install app.
                You don’t need to uninstall the main Smart Traders app.</p>}
            {showHelp && isAndroid && <a className='mkt-btn mkt-btn--ghost' href={chromeUrl}>Open Premium in Chrome</a>}
        </div>
    );
}

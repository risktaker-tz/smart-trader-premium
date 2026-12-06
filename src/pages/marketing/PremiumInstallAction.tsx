import { useEffect, useId, useState } from 'react';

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

type Platform = 'ios' | 'android' | 'mac-safari' | 'edge' | 'desktop';

function installPlatform(): Platform {
    const { userAgent: ua, platform, maxTouchPoints } = window.navigator;
    if (/iPhone|iPod|iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    if (/Edg\//i.test(ua)) return 'edge';
    if (/Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|CriOS|Edg|Firefox/i.test(ua)) return 'mac-safari';
    return 'desktop';
}

const steps: Record<Platform, string> = {
    ios: 'Open this Premium page in Safari. Tap Share → Add to Home Screen. Turn on Open as Web App if you see it, then tap Add.',
    android: 'Open this Premium page in Chrome. Tap ⋮ → Install and create shortcut → Install. Some versions call this Add to Home screen or Install app.',
    'mac-safari': 'In Safari on Mac, choose File → Add to Dock, then click Add.',
    edge: 'In Microsoft Edge, open ⋯ → More tools → Apps → Install this site as an app.',
    desktop: 'In Chrome, use the install icon in the address bar, or open ⋮ → Cast, save, and share → Install page as app. Edge also supports installing the site as an app.',
};

export default function PremiumInstallAction() {
    const [hasPrompt, setHasPrompt] = useState(() => Boolean(window.deferredPrompt));
    const [installedPremium, setInstalledPremium] = useState(isInstalledPremium);
    const [showHelp, setShowHelp] = useState(false);
    const platform = installPlatform();
    const helpId = useId();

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

    if (installedPremium) return null;
    return (
        <div style={{ marginTop: '1rem' }}>
            <button type='button' className='mkt-btn mkt-btn--ghost' onClick={() => void install()}
                aria-controls={hasPrompt ? undefined : helpId} aria-expanded={hasPrompt ? undefined : showHelp}>
                Install Smart Traders Premium
            </button>
            {showHelp && <div id={helpId}>
                <p role='status'>{steps[platform]} The main Smart Traders app stays installed.</p>
                {platform === 'android' && <a className='mkt-btn mkt-btn--ghost' href={chromeUrl}>Open Premium in Chrome</a>}
            </div>}
        </div>
    );
}

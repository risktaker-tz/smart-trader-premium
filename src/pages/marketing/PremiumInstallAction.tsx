import { useEffect, useState } from 'react';

const isStandalone = () => Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone);

export default function PremiumInstallAction() {
    const [hasPrompt, setHasPrompt] = useState(() => Boolean(window.deferredPrompt));
    const [standalone, setStandalone] = useState(isStandalone);
    const [showHelp, setShowHelp] = useState(false);
    const isAndroid = /Android/i.test(window.navigator.userAgent);

    useEffect(() => {
        const sync = () => {
            setHasPrompt(Boolean(window.deferredPrompt));
            setStandalone(isStandalone());
        };
        const installed = () => { setStandalone(true); setShowHelp(false); };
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

    if (standalone || (!hasPrompt && !isAndroid && !showHelp)) return null;
    return (
        <div style={{ marginTop: '1rem' }}>
            <button type='button' className='mkt-btn mkt-btn--ghost' onClick={() => void install()}
                aria-expanded={hasPrompt ? undefined : showHelp}>
                {hasPrompt ? 'Install Smart Traders Premium' : 'How to install Premium'}
            </button>
            {showHelp && <p role='status'>Open this Premium page in Chrome. Tap ⋮, then Add to Home screen or Install app.
                You don’t need to uninstall the main Smart Traders app.</p>}
        </div>
    );
}

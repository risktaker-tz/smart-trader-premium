import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';

const base = (process.env.PREMIUM_BASE_PATH || '/premium').replace(/\/$/, '');
const installId = `${base}/adminTZ/pwa-v2`;
const installManifest = `${base}/admin-app-manifest.json`;
type InstalledWebApp = { platform?: string; id?: string; url?: string };
type InstallNavigator = Navigator & {
    install?: () => Promise<{ manifestId?: string; webAppId?: string } | void>;
    getInstalledRelatedApps?: () => Promise<InstalledWebApp[]>;
    standalone?: boolean;
};
type InstallPrompt = { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome?: string }> };

const matches = (value: string | undefined, path: string) => {
    if (!value) return false;
    try {
        return new URL(value, window.location.origin).href === new URL(path, window.location.origin).href;
    } catch {
        return false;
    }
};

const hasAdminManifest = () =>
    matches(document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href, installManifest);

export default function AdminInstallAction() {
    const { localize } = useTranslations();
    const [installed, setInstalled] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showHint, setShowHint] = useState(false);
    const prompting = useRef(false);

    useEffect(() => {
        let active = true;
        const nav = window.navigator as InstallNavigator;
        const detect = async () => {
            if (!hasAdminManifest() || !nav.getInstalledRelatedApps) return;
            try {
                const apps = await nav.getInstalledRelatedApps();
                if (active && apps.some(app => app.platform === 'webapp' &&
                    (app.id ? matches(app.id, installId) : matches(app.url, installManifest)))) {
                    setInstalled(true);
                }
            } catch {
                // Browser detection is optional. An error is not proof of installation.
            }
        };
        const onInstalled = () => {
            if (hasAdminManifest()) setInstalled(true);
        };
        void detect();
        window.addEventListener('focus', detect);
        window.addEventListener('appinstalled', onInstalled);
        return () => {
            active = false;
            window.removeEventListener('focus', detect);
            window.removeEventListener('appinstalled', onInstalled);
        };
    }, []);

    if (installed || !hasAdminManifest()) return null;

    const install = async () => {
        if (prompting.current || !hasAdminManifest()) return;
        const nav = window.navigator as InstallNavigator;
        const prompt = window.deferredPrompt as InstallPrompt | undefined;
        prompting.current = true;
        setBusy(true);
        setShowHint(false);
        try {
            if (prompt) {
                window.deferredPrompt = null;
                window.dispatchEvent(new Event('premium:install-change'));
                await prompt.prompt();
                if ((await prompt.userChoice)?.outcome === 'accepted') setInstalled(true);
            } else if (typeof nav.install === 'function') {
                const result = await nav.install();
                const id = result?.manifestId ?? result?.webAppId;
                if (matches(id, installId)) setInstalled(true);
            } else {
                setShowHint(true);
            }
        } catch (error) {
            if (!(error instanceof DOMException) || error.name !== 'AbortError') setShowHint(true);
        } finally {
            prompting.current = false;
            setBusy(false);
        }
    };

    return (
        <div className='admin-layout__install'>
            <button
                className='admin-layout__menu-toggle'
                type='button'
                aria-label={localize('Install Admin App')}
                title={localize('Install Admin App')}
                disabled={busy}
                onClick={() => void install()}
            >
                <Download size={19} aria-hidden='true' />
            </button>
            {showHint && <small className='admin-layout__install-status' role='status'>
                {localize('Install from your browser menu.')}
            </small>}
        </div>
    );
}

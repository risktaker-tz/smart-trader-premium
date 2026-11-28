const RECOVERY_FLAG = 'dsmart.chunk_recovery_reloaded';

const isChunkFailureText = (value: unknown) => {
    const text = String(value || '').toLowerCase();
    return (
        text.includes('loading css chunk') ||
        text.includes('loading chunk') ||
        text.includes('failed to fetch dynamically imported module') ||
        text.includes('importing a module script failed')
    );
};

const isStaticAssetFailure = (target: EventTarget | null) => {
    if (!(target instanceof HTMLScriptElement || target instanceof HTMLLinkElement)) return false;

    const source =
        target instanceof HTMLScriptElement
            ? target.src
            : target.rel === 'stylesheet'
              ? target.href
              : '';

    return /\/static\/(js|css)\//.test(source);
};

const clearRuntimeCaches = async () => {
    try {
        if ('caches' in window) {
            const cacheNames = await caches.keys();
            await Promise.all(cacheNames.map(cacheName => caches.delete(cacheName)));
        }

        if ('serviceWorker' in navigator) {
            const registrations = await navigator.serviceWorker.getRegistrations();
            await Promise.all(registrations.map(registration => registration.update()));
        }
    } catch {
        // Recovery must never block the app from reloading.
    }
};

const reloadWithFreshShell = async () => {
    if (sessionStorage.getItem(RECOVERY_FLAG) === '1') return;

    sessionStorage.setItem(RECOVERY_FLAG, '1');
    await clearRuntimeCaches();

    const url = new URL(window.location.href);
    url.searchParams.set('app_refresh', Date.now().toString());
    window.location.replace(url.toString());
};

export const installChunkRecovery = () => {
    if (typeof window === 'undefined') return;

    window.addEventListener(
        'error',
        event => {
            if (isChunkFailureText(event.message) || isStaticAssetFailure(event.target)) {
                event.preventDefault();
                reloadWithFreshShell();
            }
        },
        true
    );

    window.addEventListener('unhandledrejection', event => {
        const reason = event.reason;
        if (isChunkFailureText(reason?.message || reason)) {
            event.preventDefault();
            reloadWithFreshShell();
        }
    });

    navigator.serviceWorker?.addEventListener('message', event => {
        if (event.data?.type === 'DS_CHUNK_LOAD_FAILED') reloadWithFreshShell();
    });

    window.addEventListener('load', () => {
        sessionStorage.removeItem(RECOVERY_FLAG);
    });
};

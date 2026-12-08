(() => {
    const installButton = document.getElementById('install');
    const browserLink = document.getElementById('browser');
    const status = document.getElementById('status');
    const appId = new URL('/premium/adminTZ', location.origin).href;
    const manifestURL = new URL('/premium/admin-manifest.json', location.origin).href;
    const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let nativePrompt;
    let installed = false;
    let asking = false;
    const inAppWindow = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const toURL = value => typeof value === 'string' && value.length ? new URL(value, location.origin).href : '';
    const help = () => {
        if (installed) return;
        browserLink.hidden = !inAppWindow();
        status.textContent = inAppWindow()
            ? 'This is an app window. Open this page in Chrome or Safari to install Premium Admin separately.'
            : apple
                ? 'In Safari, open Share, then choose Add to Home Screen.'
                : 'In Chrome, open the menu and choose Install app. Check that it says Smart Traders Premium Admin.';
    };
    const showInstalled = () => {
        installed = true;
        nativePrompt = undefined;
        installButton.disabled = true;
        installButton.textContent = 'Premium Admin Installed';
        status.textContent = 'Smart Traders Premium Admin is installed.';
        browserLink.hidden = true;
    };
    const checkInstalled = async () => {
        if (typeof navigator.getInstalledRelatedApps !== 'function' || installed) return;
        try {
            const related = await navigator.getInstalledRelatedApps();
            if (related.some(app => {
                if (app.platform !== 'webapp') return false;
                try { return app.id ? toURL(app.id) === appId : toURL(app.url) === manifestURL; }
                catch { return false; }
            })) showInstalled();
        } catch {
            // Unknown is not installed. Still allow the browser to offer installation.
        }
    };

    if ('serviceWorker' in navigator) {
        // Shared Premium worker, but the manifest identity and launch scope are Admin-only.
        navigator.serviceWorker.register('/premium/service-worker.js', { scope: '/premium/' }).catch(() => {});
    }
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        if (!installed) {
            nativePrompt = event;
            browserLink.hidden = true;
            status.textContent = 'Install Smart Traders Premium Admin separately from the member app.';
        }
    });
    window.addEventListener('appinstalled', () => {
        // The browser reports installation for this document's Admin manifest.
        // In a standalone parent context require an explicit install attempt or exact ID.
        if (asking || !inAppWindow()) showInstalled();
        else void checkInstalled();
    });
    window.addEventListener('focus', () => { void checkInstalled(); });
    help();
    void checkInstalled();

    installButton.addEventListener('click', async () => {
        if (installed || asking) return;
        asking = true;
        installButton.disabled = true;
        const prompt = nativePrompt;
        nativePrompt = undefined;
        try {
            if (prompt) {
                await prompt.prompt();
                const choice = await prompt.userChoice;
                if (choice.outcome === 'accepted') showInstalled();
                else if (!installed) status.textContent = 'Installation cancelled. You can try again.';
            } else if (typeof navigator.install === 'function') {
                const result = await navigator.install();
                const reportedId = result?.manifestId ?? result?.webAppId;
                // A standards-compliant result can be empty: success still refers
                // to the current document's explicitly linked Admin manifest.
                if (!reportedId || toURL(reportedId) === appId) showInstalled();
                else if (!installed) { await checkInstalled(); help(); }
            } else {
                await checkInstalled();
                help();
            }
        } catch (error) {
            if (!installed && error?.name === 'AbortError') status.textContent = 'Installation cancelled. You can try again.';
            else help();
        } finally {
            asking = false;
            if (!installed) installButton.disabled = false;
        }
    });
})();

let installPrompt = null;
const button = document.getElementById('install');
const status = document.getElementById('status');
const isAppleMobile = /iPad|iPhone|iPod/.test(navigator.userAgent);
const isInstalled = () =>
    window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

const showInstalled = () => {
    button.disabled = true;
    button.textContent = 'Admin App Installed';
    status.textContent = 'The admin app is installed and ready.';
};

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js', { scope: './' }).catch(() => {
        status.textContent = 'Installation service is temporarily unavailable.';
    });
}

if (isInstalled()) {
    showInstalled();
} else {
    window.addEventListener('beforeinstallprompt', event => {
        event.preventDefault();
        installPrompt = event;
        button.disabled = false;
        status.textContent = 'Install the secure admin app on this device.';
    });
    window.addEventListener('appinstalled', showInstalled);
    window.setTimeout(() => {
        if (!installPrompt && !isInstalled()) {
            button.disabled = false;
            status.textContent = isAppleMobile
                ? 'Use Add to Home Screen from the browser Share menu.'
                : 'Use Install app from the Chrome browser menu if the prompt does not appear.';
        }
    }, 3000);
}

button.addEventListener('click', async () => {
    if (!installPrompt) {
        status.textContent = isAppleMobile
            ? 'Use Add to Home Screen from the browser Share menu.'
            : 'Use Install app from the Chrome browser menu.';
        return;
    }
    button.disabled = true;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    installPrompt = null;
    if (choice.outcome === 'accepted') {
        showInstalled();
    } else {
        button.disabled = false;
        status.textContent = 'Installation was cancelled. You can try again from the Admin Panel.';
    }
});

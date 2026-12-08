const RECOVERY_KEY = 'premium.chunk-recovery.last-auto';
const RECOVERY_PARAM = 'app_refresh';
const COOLDOWN_MS = 120_000;
const FAILURE_TYPE = 'DS_CHUNK_LOAD_FAILED';
const PREMIUM_BASE = (process.env.PREMIUM_BASE_PATH || '/premium').replace(/\/$/, '');
const APP_PREFIX = `${PREMIUM_BASE}/static/`;

type RecoveryEnvironment = {
    href: () => string;
    now: () => number;
    online: () => boolean;
    isStarting: () => boolean;
    claimAutomatic: (at: number) => boolean;
    navigate: (href: string) => void;
    offerRetry: (retry: () => void) => void;
};

export const isPremiumChunkUrl = (value: unknown, pageHref: string) => {
    if (typeof value !== 'string' || !value) return false;
    try {
        const page = new URL(pageHref);
        const asset = new URL(value, page);
        return asset.origin === page.origin && asset.pathname.startsWith(APP_PREFIX) &&
            /\/(?:js|css)\/.+\.(?:js|mjs|css)$/i.test(asset.pathname.slice(PREMIUM_BASE.length));
    } catch { return false; }
};

export const automaticRecoveryClaim = (storage: Pick<Storage, 'getItem' | 'setItem'>, timestamp: number) => {
    try {
        const previous = Number(storage.getItem(RECOVERY_KEY));
        if (previous > 0 && timestamp - previous < COOLDOWN_MS) return false;
        storage.setItem(RECOVERY_KEY, String(timestamp));
        return true;
    } catch { return false; } // Fail closed when the guard cannot survive a reload.
};

const isChunkFailureText = (value: unknown) => {
    if (typeof value !== 'string') return false;
    return /loading (?:css )?chunk|failed to fetch dynamically imported module|importing a module script failed/i.test(value);
};

export function createChunkRecovery(env: RecoveryEnvironment) {
    let navigationStarted = false;
    let prompted = false;
    const retry = () => {
        if (navigationStarted || !env.online()) return;
        navigationStarted = true;
        const url = new URL(env.href());
        url.searchParams.set(RECOVERY_PARAM, String(env.now()));
        env.navigate(url.toString());
    };
    return () => {
        if (navigationStarted) return;
        const current = new URL(env.href());
        // Never auto-reload an already-running workspace. React.lazy may need a
        // fresh document after failure, but the member chooses when to reload.
        if (env.online() && env.isStarting() && !current.searchParams.has(RECOVERY_PARAM) && env.claimAutomatic(env.now())) {
            retry();
        } else if (!prompted) {
            prompted = true;
            env.offerRetry(retry);
        }
    };
}

function showRetry(retry: () => void) {
    const mount = () => {
        if (!document.body || document.getElementById('premium-chunk-retry')) return;
        const message = document.createElement('aside');
        message.id = 'premium-chunk-retry';
        message.setAttribute('role', 'status');
        message.style.cssText = 'position:fixed;inset:auto 12px 12px auto;z-index:2147483000;max-width:min(390px,calc(100vw - 24px));box-sizing:border-box;padding:12px 14px;border-radius:10px;background:#202630;color:#fff;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 16px #0004';
        const copy = document.createElement('p');
        copy.style.cssText = 'margin:0 0 8px;color:inherit';
        copy.textContent = navigator.onLine === false
            ? 'You’re offline. Reconnect before reloading Premium.'
            : 'A Premium screen couldn’t finish loading. Reload when it’s safe to leave this page.';
        const reload = document.createElement('button');
        reload.type = 'button';
        reload.textContent = 'Reload Premium';
        reload.style.cssText = 'font:inherit;font-weight:600;color:#202630;background:#fff;border:1px solid #fff;border-radius:6px;padding:6px 10px;cursor:pointer';
        reload.addEventListener('click', () => {
            if (navigator.onLine === false) {
                copy.textContent = 'Still offline. Reconnect and try again.';
                return;
            }
            retry();
        });
        const dismiss = document.createElement('button');
        dismiss.type = 'button';
        dismiss.textContent = 'Dismiss';
        dismiss.style.cssText = 'font:inherit;color:#fff;background:transparent;border:0;margin-inline-start:8px;padding:6px 8px;cursor:pointer';
        dismiss.addEventListener('click', () => message.remove());
        message.append(copy, reload, dismiss);
        document.body.append(message);
    };
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
}

let installed = false;
export const installChunkRecovery = () => {
    if (typeof window === 'undefined' || installed) return;
    installed = true;
    const href = () => window.location.href;
    const recover = createChunkRecovery({
        href, now: Date.now,
        online: () => navigator.onLine !== false,
        isStarting: () => document.readyState !== 'complete',
        claimAutomatic: time => {
            try { return automaticRecoveryClaim(window.sessionStorage, time); } catch { return false; }
        },
        navigate: url => window.location.replace(url),
        offerRetry: showRetry,
    });

    window.addEventListener('error', event => {
        const target = event.target;
        const source = target instanceof HTMLScriptElement ? target.src
            : target instanceof HTMLLinkElement && target.rel === 'stylesheet' ? target.href : '';
        if (isPremiumChunkUrl(source, href()) || (isChunkFailureText(event.message) && isPremiumChunkUrl(event.filename, href()))) recover();
    }, true);

    window.addEventListener('unhandledrejection', event => {
        const reason = event.reason;
        const message = typeof reason === 'string' ? reason : reason?.message;
        if (!isChunkFailureText(message)) return;
        const textUrl = typeof message === 'string' ? message.match(/(?:https?:\/\/[^\s()'"]+|\/premium\/static\/[^\s()'"]+)/)?.[0] : undefined;
        if (isPremiumChunkUrl(reason?.request ?? textUrl, href())) recover();
    });

    navigator.serviceWorker?.addEventListener('message', event => {
        if (event.data?.type === FAILURE_TYPE && isPremiumChunkUrl(event.data?.url, href())) recover();
    });
};

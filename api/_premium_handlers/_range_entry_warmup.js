// A short pre-entry window lets a permitted reconnect happen before the grid boundary.
const LEAD_MS = 45_000;
const MIN_ORDER_HEADROOM_MS = 3_000;

const waitUntil = (at, signal, now = Date.now) => new Promise(resolve => {
    const remaining = at - now();
    if (signal?.aborted || remaining <= 0) return resolve(!signal?.aborted);
    const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve(!signal?.aborted);
    };
    const timer = setTimeout(finish, remaining);
    signal?.addEventListener('abort', finish, { once: true });
});

const warmRangeEntry = async ({
    broker, dueMs, signal, mayContinue, now = Date.now, wait = waitUntil, observe = () => {},
}) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
        if (signal?.aborted) return;
        if (!(await mayContinue())) break;
        try {
            await broker.prepareConnection();
            observe('connected', attempt);
            break;
        } catch (error) {
            if (!error?.brokerRateLimited) break;
            const currentTime = now();
            const fallback = Number.isFinite(error.retryAfterSeconds) && error.retryAfterSeconds >= 0
                ? error.retryAfterSeconds : 60;
            const retryAt = Number.isFinite(error.retryAtMs) ? Math.max(currentTime, error.retryAtMs)
                : currentTime + Math.max(1, fallback) * 1000;
            const retrySeconds = Math.ceil((retryAt - currentTime) / 1000);
            observe('throttled', attempt, retrySeconds);
            // Preserve the failed connection in this batch if there is no room for a legal retry.
            // The entry handler then sees the original limit and skips this boundary.
            if (attempt === 2 || retryAt > dueMs - MIN_ORDER_HEADROOM_MS || !await wait(retryAt, signal, now)) break;
            broker.clearFailedConnection();
        }
    }

    if (await wait(dueMs, signal, now)) {
        broker.clearClosedConnection();
    }
};

module.exports = { LEAD_MS, warmRangeEntry };

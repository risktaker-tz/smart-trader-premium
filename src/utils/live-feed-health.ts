export const LIVE_FEED_STALE_AFTER_MS = 15_000;
export const LIVE_FEED_WATCHDOG_INTERVAL_MS = 5_000;
export const DIGIT_STREAM_ENSURE_EVENT = 'digit-stream:ensure-live';

export const shouldRecoverLiveFeed = (
    enabled: boolean,
    lastTickAt: number,
    now = Date.now(),
    staleAfterMs = LIVE_FEED_STALE_AFTER_MS
): boolean => enabled && lastTickAt > 0 && now - lastTickAt >= staleAfterMs;

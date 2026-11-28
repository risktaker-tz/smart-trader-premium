import { LIVE_FEED_STALE_AFTER_MS, shouldRecoverLiveFeed } from '../live-feed-health';

describe('live feed health', () => {
    it('recovers an enabled feed after its tick deadline', () => {
        expect(shouldRecoverLiveFeed(true, 1_000, 1_000 + LIVE_FEED_STALE_AFTER_MS)).toBe(true);
    });

    it('does not recover a current, disabled, or uninitialised feed', () => {
        expect(shouldRecoverLiveFeed(true, 1_000, 1_000 + LIVE_FEED_STALE_AFTER_MS - 1)).toBe(false);
        expect(shouldRecoverLiveFeed(false, 1_000, 1_000 + LIVE_FEED_STALE_AFTER_MS)).toBe(false);
        expect(shouldRecoverLiveFeed(true, 0, Number.MAX_SAFE_INTEGER)).toBe(false);
    });
});

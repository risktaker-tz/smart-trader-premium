import { act, renderHook } from '@testing-library/react';
import { analysis_api } from '@/external/bot-skeleton';
import { DIGIT_STREAM_ENSURE_EVENT, LIVE_FEED_STALE_AFTER_MS } from '@/utils/live-feed-health';
import { useDigitStream } from '../useDigitStream';

jest.mock('@/hooks/useStore', () => ({ useStore: () => ({ chart_store: { symbol: 'R_100' } }) }));
jest.mock('@/external/bot-skeleton', () => ({
    api_base: { pip_sizes: { R_100: 2 } },
    analysis_api: { init: jest.fn(), api: {} },
}));

describe('healthy digit feed during Start/Stop', () => {
    let send: jest.Mock;
    let forget: jest.Mock;
    beforeEach(() => {
        jest.useFakeTimers();
        forget = jest.fn().mockResolvedValue({});
        send = jest.fn((request: any) => Promise.resolve(request.ticks_history
            ? { history: { prices: [100.12], times: [100], pip_size: 2 } }
            : { subscription: { id: 'ticks' }, tick: { symbol: 'R_100', epoch: 101, quote: 100.13 } }));
        (analysis_api as any).api = { connection: { readyState: 1 }, send, forget,
            onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }) };
    });
    afterEach(() => jest.useRealTimers());

    it('preserves the healthy subscription and analysis history on repeated ensure events', async () => {
        const { result, unmount } = renderHook(() => useDigitStream());
        await act(async () => { await jest.advanceTimersByTimeAsync(0); });
        expect(result.current.isLoading).toBe(false);
        const quotes = result.current.quotes;
        const initialRequests = send.mock.calls.length;
        await act(async () => {
            window.dispatchEvent(new Event(DIGIT_STREAM_ENSURE_EVENT));
            window.dispatchEvent(new Event(DIGIT_STREAM_ENSURE_EVENT));
            await jest.advanceTimersByTimeAsync(0);
        });
        expect(forget).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledTimes(initialRequests);
        expect(result.current.quotes).toBe(quotes);
        unmount();
    });

    it('still recovers a stale feed and cleans up when disabled', async () => {
        const { rerender, unmount } = renderHook(({ enabled }) => useDigitStream(enabled), { initialProps: { enabled: true } });
        await act(async () => { await jest.advanceTimersByTimeAsync(0); });
        await act(async () => { await jest.advanceTimersByTimeAsync(LIVE_FEED_STALE_AFTER_MS); });
        expect(send.mock.calls.filter(([request]) => request.ticks_history)).toHaveLength(2);
        rerender({ enabled: false });
        const count = send.mock.calls.length;
        await act(async () => {
            window.dispatchEvent(new Event(DIGIT_STREAM_ENSURE_EVENT));
            await jest.advanceTimersByTimeAsync(LIVE_FEED_STALE_AFTER_MS * 2);
        });
        expect(send).toHaveBeenCalledTimes(count);
        unmount();
    });
});

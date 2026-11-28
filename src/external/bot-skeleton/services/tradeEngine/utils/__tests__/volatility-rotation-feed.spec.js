import { createVolatilityRotationFeed } from '../volatility-rotation-feed';

const marketTick = (symbol, id, epoch, quote = 100.01) => ({
    msg_type: 'tick',
    subscription: { id },
    tick: { symbol, epoch, quote, pip_size: 2 },
});

const createApi = () => {
    const listeners = new Set();
    return {
        connection: Object.assign(new EventTarget(), { readyState: 1 }),
        onMessage: () => ({
            subscribe: listener => {
                listeners.add(listener);
                return { unsubscribe: () => listeners.delete(listener) };
            },
        }),
        send: jest.fn(async ({ ticks }) => marketTick(ticks, 'stream-' + ticks, 100)),
        forget: jest.fn(async () => null),
        push: data => listeners.forEach(listener => listener({ data })),
    };
};

it('starts a clean live pair on the new market and ignores old, duplicate and out-of-order ticks', async () => {
    const api = createApi();
    const feed1 = createVolatilityRotationFeed(api, '1HZ10V', () => 2, () => true);
    expect(await feed1.start()).toBe(true);
    api.push(marketTick('1HZ10V', 'stream-1HZ10V', 101));
    expect(feed1.read().pair).toEqual([1]);
    feed1.stop();
    expect(api.forget).toHaveBeenCalledWith('stream-1HZ10V');

    const feed2 = createVolatilityRotationFeed(api, 'R_10', () => 2, () => true);
    expect(await feed2.start()).toBe(true);
    const waiting = feed2.wait(0);
    api.push(marketTick('1HZ10V', 'stream-1HZ10V', 102));
    api.push(marketTick('R_10', 'stale-R_10', 102));
    expect(feed2.read().pair).toEqual([]);
    api.push(marketTick('R_10', 'stream-R_10', 102, 100.1));
    await expect(waiting).resolves.toBe(true);
    api.push(marketTick('R_10', 'stream-R_10', 102));
    api.push(marketTick('R_10', 'stream-R_10', 101));
    api.push(marketTick('R_10', 'stream-R_10', 103));
    expect(feed2.read()).toEqual({ symbol: 'R_10', epoch: 103, digit: 1, pair: [0, 1] });
    feed2.stop();
});

it('cancels a pending tick wait when the feed is stopped', async () => {
    const api = createApi();
    const feed = createVolatilityRotationFeed(api, 'R_10', () => 2, () => true);
    await feed.start();
    const pending = feed.wait(0);
    feed.stop();
    await expect(pending).resolves.toBe(false);
    expect(feed.read().pair).toEqual([]);
});

it('seeds a strategy window from subscribed history and invalidates it on stop', async () => {
    const api = createApi();
    api.send.mockResolvedValue({
        echo_req: { ticks_history: 'R_10' },
        history: { times: [100, 101], prices: [100.01, 100.02] },
        subscription: { id: 'owned-history' },
    });
    const window = { size: 2, seed: jest.fn(), observe: jest.fn(), invalidate: jest.fn() };
    const feed = createVolatilityRotationFeed(api, 'R_10', () => 2, () => true, window);
    expect(await feed.start()).toBe(true);
    expect(window.seed).toHaveBeenCalledWith([{ epoch: 100, digit: 1 }, { epoch: 101, digit: 2 }]);
    api.push(marketTick('R_10', 'owned-history', 101));
    api.push(marketTick('R_10', 'other-stream', 102));
    expect(window.observe).not.toHaveBeenCalled();
    api.push(marketTick('R_10', 'owned-history', 102));
    expect(window.observe).toHaveBeenCalledWith({ epoch: 102, digit: 1 });
    feed.stop();
    expect(window.invalidate).toHaveBeenCalledTimes(1);
});

it.each([
    ['short', [100]],
    ['duplicate', [100, 100]],
    ['out of order', [101, 100]],
])('rejects %s broker history before the market can receive live updates', async (_label, times) => {
    const api = createApi();
    api.send.mockResolvedValue({
        echo_req: { ticks_history: 'R_10' },
        history: { times, prices: times.map(() => 100.01) },
        subscription: { id: 'incomplete-history' },
    });
    const historyWindow = { size: 2, seed: jest.fn(), observe: jest.fn(), invalidate: jest.fn() };
    const feed = createVolatilityRotationFeed(api, 'R_10', () => 2, () => true, historyWindow);
    expect(await feed.start()).toBe(false);
    expect(api.send).toHaveBeenCalledWith({
        ticks_history: 'R_10', count: 2, end: 'latest', style: 'ticks', subscribe: 1,
    });
    expect(historyWindow.seed).not.toHaveBeenCalled();
    api.push(marketTick('R_10', 'incomplete-history', 102));
    expect(historyWindow.observe).not.toHaveBeenCalled();
    expect(api.forget).toHaveBeenCalledWith('incomplete-history');
});

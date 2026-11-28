// ═══════════════════════════════════════════════════════════════════
// Accumulators chart feed — the CORRECT Deriv accumulators chart API.
//
// Verifies against a fake WebSocket that the feed speaks exactly the
// API documented at developers.deriv.com (llms.txt):
//   • connects to the public market-data endpoint (no OTP, no auth);
//   • the ACCU proposal request addresses the market as
//     `underlying_symbol` (NEVER `symbol`), carries basis:'stake',
//     contract_type:'ACCU', growth_rate, subscribe:1, and rides the
//     limit_order.take_profit only when a positive value is given;
//   • the mapped proposal info carries the PREVIOUS tick's barrier
//     pair (delayed display) and the cross verdict of the current
//     spot against that displayed pair;
//   • getQuotes is a ticks_history snapshot (ticks vs candles);
//   • subscribeQuotes opens a live ticks_history subscription whose
//     tick pushes are emitted as SmartCharts quote objects, and the
//     release forgets the server subscription after the linger;
//   • chartData maps active_symbols + trading_times exactly like the
//     standalone app (display-name fallbacks included).
// ═══════════════════════════════════════════════════════════════════

import {
    DERIV_PUBLIC_WS_URL,
    getAccumulatorChartFeed,
    resetAccumulatorChartFeedForTests,
    type AccumulatorProposalInfo,
} from '../accumulator-chart-feed';

// ─── Fake WebSocket ─────────────────────────────────────────────────────

type TFrame = Record<string, unknown>;

const instances: FakeWebSocket[] = [];

class FakeWebSocket {
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
    readyState = FakeWebSocket.CONNECTING;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    sent: string[] = [];
    url: string;

    constructor(url: string) {
        instances.push(this);
        this.url = url;
        setTimeout(() => {
            this.readyState = FakeWebSocket.OPEN;
            this.onopen?.();
        }, 0);
    }

    send(data: string) {
        this.sent.push(data);
    }

    close() {
        this.readyState = FakeWebSocket.CLOSED;
    }

    /** The last frame sent with the given top-level key. */
    frame(key: string): TFrame | undefined {
        for (let index = this.sent.length - 1; index >= 0; index -= 1) {
            const parsed = JSON.parse(this.sent[index]) as TFrame;
            if (key in parsed) return parsed;
        }
        return undefined;
    }

    /** Server → client push echoing the request's req_id. */
    serverPush(frame: TFrame) {
        this.onmessage?.({ data: JSON.stringify(frame) });
    }
}

const lastSocket = (): FakeWebSocket => instances[instances.length - 1];

const flushAsync = async (rounds = 6) => {
    for (let round = 0; round < rounds; round += 1) {
        await Promise.resolve();
        await new Promise(resolve => setTimeout(resolve, 0));
    }
};

describe('accumulator chart feed — the developers.deriv.com public API', () => {
    let originalWebSocket: unknown;

    beforeEach(() => {
        instances.length = 0;
        originalWebSocket = global.WebSocket;
        (global as { WebSocket: unknown }).WebSocket = FakeWebSocket as unknown as typeof WebSocket;
        resetAccumulatorChartFeedForTests();
    });

    afterEach(() => {
        resetAccumulatorChartFeedForTests();
        (global as { WebSocket: unknown }).WebSocket = originalWebSocket;
    });

    it('connects to the public market-data endpoint (no OTP, no auth)', async () => {
        const feed = getAccumulatorChartFeed();
        feed.getQuotes({ symbol: 'R_100' }).catch(() => undefined);
        await flushAsync();
        expect(lastSocket().url).toBe(DERIV_PUBLIC_WS_URL);
        expect(lastSocket().url).toContain('/ws/public');
    });

    it('sends the ACCU proposal with underlying_symbol, stake basis and growth rate — never the legacy symbol field', async () => {
        const feed = getAccumulatorChartFeed();
        feed.subscribeAccumulatorProposal(
            { symbol: 'R_100', amount: 10, growthRate: 0.03, currency: 'USD', takeProfit: null },
            () => undefined,
        );
        await flushAsync();
        const frame = lastSocket().frame('proposal');
        expect(frame).toBeDefined();
        expect(frame).toMatchObject({
            proposal: 1,
            amount: 10,
            basis: 'stake',
            contract_type: 'ACCU',
            currency: 'USD',
            underlying_symbol: 'R_100',
            growth_rate: 0.03,
            subscribe: 1,
        });
        // The legacy field must not ride the request — llms.txt:
        // "the symbol field is `underlying_symbol`".
        expect(frame!.symbol).toBeUndefined();
        // No take-profit limit while none is configured.
        expect(frame!.limit_order).toBeUndefined();
    });

    it('rides limit_order.take_profit only when a positive take-profit is configured', async () => {
        const feed = getAccumulatorChartFeed();
        feed.subscribeAccumulatorProposal(
            { symbol: 'R_100', amount: 10, growthRate: 0.03, currency: 'USD', takeProfit: 12.5 },
            () => undefined,
        );
        await flushAsync();
        const frame = lastSocket().frame('proposal');
        expect(frame!.limit_order).toEqual({ take_profit: 12.5 });
    });

    it('maps the proposal stream with the app\u2019s delayed-display rule and cross verdict', async () => {
        const feed = getAccumulatorChartFeed();
        const received: AccumulatorProposalInfo[] = [];
        feed.subscribeAccumulatorProposal(
            { symbol: 'R_100', amount: 10, growthRate: 0.03, currency: 'USD', takeProfit: null },
            proposal => received.push(proposal),
        );
        await flushAsync();
        const socket = lastSocket();
        const reqId = socket.frame('proposal')!.req_id as number;

        // Tick 1 — the very first barrier pair is shown immediately.
        socket.serverPush({
            msg_type: 'proposal',
            req_id: reqId,
            subscription: { id: 'accu-sub-1' },
            proposal: {
                id: 'prop-1',
                ask_price: 10,
                payout: 12.5,
                longcode: 'Earn 3.00% payout per tick',
                spot: 613.5,
                validation_params: { stake: { min: '0.35' } },
                contract_details: {
                    high_barrier: '620.25',
                    low_barrier: '606.75',
                    maximum_payout: 913.75,
                    maximum_ticks: 85,
                    tick_size_barrier_percentage: '0.05369',
                    barrier_spot_distance: '6.75',
                },
            },
        });
        expect(received[0]).toMatchObject({
            id: 'prop-1',
            askPrice: 10,
            payout: 12.5,
            minStake: 0.35,
            maxPayout: 913.75,
            maxTicks: 85,
            barrierPercentage: '±0.05369',
            highBarrier: '620.25',
            lowBarrier: '606.75',
            barrierSpotDistance: '6.75',
            hasCrossedBarrier: false,
        });

        // Tick 2 — the DISPLAYED pair is still tick 1's; the current spot
        // 630 crosses it → red verdict, displayed pair unchanged.
        socket.serverPush({
            msg_type: 'proposal',
            req_id: reqId,
            proposal: {
                id: 'prop-1',
                spot: 630,
                contract_details: { high_barrier: '622.00', low_barrier: '608.50' },
            },
        });
        expect(received[1]).toMatchObject({
            highBarrier: '620.25',
            lowBarrier: '606.75',
            hasCrossedBarrier: true,
        });

        // Tick 3 — the spot retreats inside; the displayed pair advances
        // to tick 2's and the verdict returns to green.
        socket.serverPush({
            msg_type: 'proposal',
            req_id: reqId,
            proposal: {
                id: 'prop-1',
                spot: 615,
                contract_details: { high_barrier: '624.00', low_barrier: '610.00' },
            },
        });
        expect(received[2]).toMatchObject({
            highBarrier: '622.00',
            lowBarrier: '608.50',
            hasCrossedBarrier: false,
        });

        // Releasing forgets the server subscription captured from the
        // first frame.
        jest.useFakeTimers();
        feed.unsubscribeQuotes(); // no-op for the proposal path
        const unsubscribe = feed.subscribeAccumulatorProposal(
            { symbol: 'R_100', amount: 10, growthRate: 0.03, currency: 'USD', takeProfit: null },
            () => undefined,
        );
        unsubscribe();
        jest.useRealTimers();
        await flushAsync();
        expect(socket.frame('forget')).toMatchObject({ forget: 'accu-sub-1' });
    });

    it('routes proposal pushes by subscription id even when the push carries no req_id', async () => {
        const feed = getAccumulatorChartFeed();
        const received: AccumulatorProposalInfo[] = [];
        feed.subscribeAccumulatorProposal(
            { symbol: 'R_100', amount: 10, growthRate: 0.03, currency: 'USD', takeProfit: null },
            proposal => received.push(proposal),
        );
        await flushAsync();
        const socket = lastSocket();
        // The first response (echoing req_id) captures the server-side
        // subscription id; pushes may then arrive WITHOUT a req_id and
        // still route — by subscription id.
        socket.serverPush({
            msg_type: 'proposal',
            req_id: 1,
            subscription: { id: 'accu-sub-1' },
            proposal: {
                id: 'prop-1', spot: 613.5,
                contract_details: { high_barrier: '620.00', low_barrier: '606.00' },
            },
        });
        expect(received[0]?.highBarrier).toBe('620.00');
        socket.serverPush({
            msg_type: 'proposal',
            subscription: { id: 'accu-sub-1' },
            proposal: {
                id: 'prop-1', spot: 613.5,
                contract_details: { high_barrier: '620.25', low_barrier: '606.75' },
            },
        });
        // The push routed (a second mapping fired) — its DISPLAYED pair is
        // still the previous tick's, per the delayed-display rule.
        expect(received).toHaveLength(2);
        expect(received[1]?.highBarrier).toBe('620.00');
    });

    it('getQuotes is a ticks_history snapshot — ticks by default, candles with a granularity', async () => {
        const feed = getAccumulatorChartFeed();
        const ticksPromise = feed.getQuotes({ symbol: 'R_100', count: 500 });
        await flushAsync();
        expect(lastSocket().frame('ticks_history')).toMatchObject({
            ticks_history: 'R_100',
            style: 'ticks',
            count: 500,
            end: 'latest',
            adjust_start_time: 1,
        });
        const reqId = lastSocket().frame('ticks_history')!.req_id as number;
        lastSocket().serverPush({ req_id: reqId, history: { prices: ['1'], times: [1] } });
        await expect(ticksPromise).resolves.toMatchObject({ history: { prices: ['1'] } });

        const candlesPromise = feed.getQuotes({ symbol: 'R_100', granularity: 60, count: 200 });
        await flushAsync();
        expect(lastSocket().frame('ticks_history')).toMatchObject({
            ticks_history: 'R_100',
            style: 'candles',
            granularity: 60,
        });
        lastSocket().serverPush({ req_id: lastSocket().frame('ticks_history')!.req_id, history: { candles: [] } });
        await expect(candlesPromise).resolves.toMatchObject({ history: { candles: [] } });
    });

    it('subscribeQuotes opens a live ticks subscription and emits tick pushes as SmartCharts quote objects', async () => {
        const feed = getAccumulatorChartFeed();
        const quotes: Array<Record<string, unknown>> = [];
        const unsubscribe = feed.subscribeQuotes({ symbol: 'R_100', granularity: 0 }, quote => quotes.push(quote));
        await flushAsync();
        const socket = lastSocket();
        const frame = socket.frame('ticks_history');
        expect(frame).toMatchObject({
            ticks_history: 'R_100',
            style: 'ticks',
            count: 1,
            end: 'latest',
            adjust_start_time: 1,
            subscribe: 1,
        });
        const reqId = frame!.req_id as number;
        socket.serverPush({
            msg_type: 'tick',
            req_id: reqId,
            subscription: { id: 'ticks-1' },
            tick: { epoch: 1750000000, quote: 623.47, symbol: 'R_100', id: 'ticks-1' },
        });
        expect(quotes).toHaveLength(1);
        expect(quotes[0]).toMatchObject({ Close: 623.47, Date: new Date(1750000000 * 1000).toISOString() });
        expect((quotes[0].DT as Date).getTime()).toBe(1750000000 * 1000);
        expect(typeof quotes[0].tick).toBe('object');

        // Release → the pair lingers, then the server forget lands.
        jest.useFakeTimers();
        unsubscribe();
        jest.advanceTimersByTime(600);
        jest.useRealTimers();
        await flushAsync();
        expect(socket.frame('forget')).toMatchObject({ forget: 'ticks-1' });
    });

    it('reuses one live stream per symbol/granularity pair and forgets only after the last consumer leaves', async () => {
        const feed = getAccumulatorChartFeed();
        const first = feed.subscribeQuotes({ symbol: 'R_100' }, () => undefined);
        await flushAsync();
        const socket = lastSocket();
        const sentCount = socket.sent.length;
        const second = feed.subscribeQuotes({ symbol: 'R_100' }, () => undefined);
        await flushAsync();
        // No second server subscription for the same pair.
        expect(socket.sent.length).toBe(sentCount);

        // The first response frame captures the server-side subscription
        // id — the release path forgets exactly that subscription.
        const reqId = socket.frame('ticks_history')!.req_id as number;
        socket.serverPush({
            msg_type: 'history',
            req_id: reqId,
            subscription: { id: 'ticks-1' },
            history: { prices: [], times: [] },
        });

        // One consumer leaves — the stream stays alive.
        jest.useFakeTimers();
        first();
        jest.advanceTimersByTime(600);
        expect(socket.frame('forget')).toBeUndefined();
        // The last consumer leaves — the linger elapses and the forget lands.
        second();
        jest.advanceTimersByTime(600);
        jest.useRealTimers();
        // The forget rides the socket once the send's microtasks flush.
        await flushAsync();
        expect(socket.frame('forget')).toMatchObject({ forget: 'ticks-1' });
    });

    it('loadChartData maps active_symbols + trading_times into the chartData payload with display-name fallbacks', async () => {
        const feed = getAccumulatorChartFeed();
        const promise = feed.loadChartData();
        await flushAsync();
        const socket = lastSocket();
        const activeFrame = socket.frame('active_symbols')!;
        const tradingFrame = socket.frame('trading_times')!;
        expect(activeFrame).toMatchObject({ active_symbols: 'brief' });
        expect(tradingFrame).toMatchObject({ trading_times: 'today' });

        socket.serverPush({
            req_id: activeFrame.req_id,
            active_symbols: [
                {
                    underlying_symbol: 'R_100',
                    underlying_symbol_name: 'Volatility 100 Index',
                    exchange_is_open: 1,
                    is_trading_suspended: 0,
                    market: 'synthetic_index',
                    pip_size: 0.01,
                    subgroup: 'synthetics',
                    submarket: 'random_index',
                    underlying_symbol_type: 'stockindex',
                },
                {
                    underlying_symbol: 'WLDAUD',
                    underlying_symbol_name: 'WLDAUD',
                    exchange_is_open: 0,
                    is_trading_suspended: 0,
                    market: 'basket_index',
                    pip_size: 0.01,
                    subgroup: 'baskets',
                    submarket: 'forex_basket',
                    underlying_symbol_type: 'basket_index',
                },
            ],
        });
        socket.serverPush({
            req_id: tradingFrame.req_id,
            trading_times: {
                markets: [
                    {
                        submarkets: [
                            {
                                symbols: [
                                    {
                                        underlying_symbol: 'R_100',
                                        times: { open: ['00:00:00'], close: ['23:59:59'] },
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        });

        const chartData = await promise;
        expect(chartData).toBeDefined();
        expect(chartData!.activeSymbols).toHaveLength(2);
        expect(chartData!.activeSymbols[0]).toMatchObject({
            symbol: 'R_100',
            display_name: 'Volatility 100 Index',
            market_display_name: 'Derived',
            submarket_display_name: 'Continuous Indices',
            subgroup_display_name: 'Synthetics',
            pip: 0.01,
        });
        // The display-name fallback maps kick in for the basket symbol.
        expect(chartData!.activeSymbols[1]).toMatchObject({
            display_name: 'WLDAUD',
            market_display_name: 'Baskets',
            submarket_display_name: 'Forex Basket',
            subgroup_display_name: 'Baskets',
        });
        // Every active symbol has a tradingTimes entry — the chart's
        // internal getDelayedMinutes() reads it unguarded.
        expect(chartData!.tradingTimes.R_100).toMatchObject({ isOpen: true });
        expect(chartData!.tradingTimes.WLDAUD).toMatchObject({ isOpen: false });
    });
});

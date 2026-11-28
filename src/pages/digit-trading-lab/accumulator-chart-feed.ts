// ═══════════════════════════════════════════════════════════════════
// Accumulators chart feed — the CORRECT Deriv accumulators chart API
// ═══════════════════════════════════════════════════════════════════
// The standalone Accumulators app
// (github.com/risktaker-tz/Accumulators) feeds its chart from the
// official Deriv API documented at developers.deriv.com (llms.txt):
//
//   • Public market data — connect directly to
//       wss://api.derivws.com/trading/v1/options/ws/public
//     (no OTP, no auth) — this module owns exactly that connection.
//   • "Use ONLY this API; the symbol field is `underlying_symbol`" —
//     every request here addresses the market as `underlying_symbol`.
//   • The ACCU proposal stream — proposal:1 with basis:'stake',
//     contract_type:'ACCU', growth_rate and the optional
//     limit_order.take_profit — no duration, no barrier; the growing
//     barrier pair arrives in contract_details.high_barrier /
//     low_barrier on every tick, exactly what the chart renders.
//
// The module is a self-contained singleton: one shared WebSocket with
// ping keep-alive, exponential-backoff reconnect and full re-subscribe
// on reopen. It exposes the three quote functions SmartCharts
// (@deriv-com/smartcharts-champion) consumes — getQuotes,
// subscribeQuotes, unsubscribeQuotes — plus the accumulator proposal
// stream and the chartData payload (active_symbols + trading_times)
// SmartCharts requires at mount. Everything mirrors the standalone
// app's own hooks (use-smartcharts-api.ts, use-accumulator-proposal.ts,
// use-smartchart-chart-data.ts) shape for shape, so the chart behaves
// byte-for-byte like the app's chart while using the lab's identity —
// nothing else in the lab is touched.
// ═══════════════════════════════════════════════════════════════════

// ─── Public API surface (llms.txt: public market data, no auth) ────────

export const DERIV_PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

/** SmartCharts symbol entry — every field the chart reads without null
 * guards, mapped exactly like the standalone app maps it. */
export interface AccumulatorChartSymbol {
    symbol: string;
    display_name: string;
    exchange_is_open: 0 | 1;
    is_trading_suspended: 0 | 1;
    market: string;
    market_display_name: string;
    pip: number;
    subgroup: string;
    subgroup_display_name: string;
    submarket: string;
    submarket_display_name: string;
    symbol_type: string;
}

export interface AccumulatorChartData {
    tradingTimes: Record<string, { isOpen: boolean; openTime: string; closeTime: string }>;
    activeSymbols: AccumulatorChartSymbol[];
}

export interface AccumulatorProposalParams {
    symbol: string;
    amount: number;
    /** Per-tick growth fraction (e.g. 0.03 = the 3% default). */
    growthRate: number;
    currency: string;
    /** Optional take-profit limit in account currency. */
    takeProfit?: number | null;
}

/** One mapped ACCU proposal push — the standalone app's
 * AccumulatorProposalInfo, field for field. */
export interface AccumulatorProposalInfo {
    id: string;
    askPrice: number;
    payout: number;
    longcode: string;
    minStake: number;
    maxPayout: number;
    maxTicks: number;
    /** Barrier distance as percentage string e.g. "±0.04048%". */
    barrierPercentage: string;
    /** High barrier value (absolute) — the PREVIOUS tick's pair. */
    highBarrier: string;
    /** Low barrier value (absolute) — the PREVIOUS tick's pair. */
    lowBarrier: string;
    /** Barrier distance from spot price (absolute number as string). */
    barrierSpotDistance: string;
    /** Whether the current spot has crossed the displayed barriers. */
    hasCrossedBarrier: boolean;
}

type TQuoteCallback = (quote: Record<string, unknown>) => void;
type TProposalCallback = (proposal: AccumulatorProposalInfo) => void;

interface TAccumulatorProposalResponse {
    proposal?: {
        id?: string;
        ask_price?: number;
        payout?: number;
        longcode?: string;
        spot?: number | string;
        spot_time?: number | string;
        date_start?: number | string;
        validation_params?: {
            stake?: { min?: string };
            payout?: { max?: string };
            max_ticks?: number;
        };
        contract_details?: {
            barrier_spot_distance?: string;
            high_barrier?: string;
            last_tick_epoch?: number;
            low_barrier?: string;
            maximum_payout?: number;
            maximum_ticks?: number;
            tick_size_barrier?: number;
            tick_size_barrier_percentage?: string;
        };
    };
    subscription?: { id?: string };
    error?: { code?: string; message?: string };
    req_id?: number;
}

// ─── Display-name fallbacks (the standalone app's own resolvers) ───────
// The active_symbols response may omit the *_display_name fields; the
// standalone app falls back to these static maps so the chart's market
// browser always shows correct labels.

const MARKET_DISPLAY_NAMES: Record<string, string> = {
    forex: 'Forex',
    indices: 'Stock Indices',
    stocks: 'Stocks',
    commodities: 'Commodities',
    cryptocurrency: 'Cryptocurrencies',
    synthetic_index: 'Derived',
    basket_index: 'Baskets',
    energy: 'Energy',
    metals: 'Metals',
    agricultural: 'Agricultural',
};

const SUBMARKET_DISPLAY_NAMES: Record<string, string> = {
    major_pairs: 'Major Pairs',
    minor_pairs: 'Minor Pairs',
    exotic_pairs: 'Exotic Pairs',
    smart_fx: 'Smart FX',
    americas: 'American indices',
    asia_oceania: 'Asian indices',
    europe_africa: 'European indices',
    europe: 'European indices',
    americas_OTC: 'American indices',
    asia_oceania_OTC: 'Asian indices',
    europe_OTC: 'European indices',
    otc_index: 'OTC Indices',
    random_index: 'Continuous Indices',
    random_daily: 'Daily Reset Indices',
    crash_boom: 'Crash/Boom Indices',
    crash_index: 'Crash/Boom Indices',
    jump_index: 'Jump Indices',
    step_index: 'Step Indices',
    volatility_indices: 'Volatility Indices',
    range_break_indices: 'Range Break Indices',
    forex_basket: 'Forex Basket',
    commodity_basket: 'Commodities Basket',
    cryptocurrency_basket: 'Cryptocurrency Basket',
    energy_basket: 'Energy Basket',
    precious_metals: 'Precious Metals',
    base_metals: 'Base Metals',
    grains: 'Grains',
    soft_commodities: 'Soft Commodities',
    livestock: 'Livestock',
    crypto_usd: 'Cryptocurrencies',
    non_stable_coin: 'Cryptocurrencies',
    crypto_non_usd: 'Crypto/Non-USD',
    us_stocks: 'US Stocks',
    european_stocks: 'European Stocks',
    asian_stocks: 'Asian Stocks',
    metals: 'Metals',
};

const SUBGROUP_DISPLAY_NAMES: Record<string, string> = {
    none: '',
    major: 'Major',
    minor: 'Minor',
    exotic: 'Exotic',
    micro: 'Micro',
    smart: 'Smart',
    baskets: 'Baskets',
    synthetics: 'Synthetics',
    commodities_basket: 'Commodities Basket',
    forex_basket: 'Forex Basket',
    forex: 'Forex',
    indices: 'Indices',
    commodities: 'Commodities',
    energy: 'Energy',
    metals: 'Metals',
    agricultural: 'Agricultural',
    cryptocurrencies: 'Cryptocurrencies',
    stocks: 'Stocks',
};

/** Converts a snake_case or kebab-case key to Title Case. */
const formatRawKey = (raw: string): string => {
    if (!raw) return '';
    return raw
        .replace(/[_-]/g, ' ')
        .split(' ')
        .map(word => (word.length ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word))
        .join(' ')
        .trim();
};

const getMarketDisplayName = (market: string): string =>
    MARKET_DISPLAY_NAMES[market] ?? formatRawKey(market);
const getSubmarketDisplayName = (submarket: string): string =>
    SUBMARKET_DISPLAY_NAMES[submarket] ?? formatRawKey(submarket);
const getSubgroupDisplayName = (subgroup: string): string => {
    if (subgroup === 'none') return '';
    return SUBGROUP_DISPLAY_NAMES[subgroup] ?? formatRawKey(subgroup);
};

// ─── The feed singleton ─────────────────────────────────────────────────

const PING_INTERVAL_MS = 30000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 8000;
const REQUEST_TIMEOUT_MS = 20000;
/** How long a quote stream is kept alive after its last consumer leaves
 * (the standalone app's QUOTE_FORGET_LINGER_MS) — a remount reuses the
 * live stream instead of racing the departing one's `forget`. */
const QUOTE_FORGET_LINGER_MS = 500;

interface TQuoteStream {
    request: Record<string, unknown>;
    consumers: Set<TQuoteCallback>;
    subscriptionId: string | null;
    reqId: number;
    /** Pending forget timer while the stream lingers with no consumers. */
    forgetTimer: ReturnType<typeof setTimeout> | null;
}

interface TProposalSubscription {
    reqId: number;
    subscriptionId: string | null;
    callback: TProposalCallback;
    params: AccumulatorProposalParams;
    /** The standalone app's delayed-display state: the PREVIOUS tick's
     * barrier pair is what the chart shows — the current spot is judged
     * against it. */
    previousBarriers: { high: string; low: string } | null;
}

type TPendingRequest = {
    resolve: (value: Record<string, unknown>) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
};

export class AccumulatorChartFeed {
    private ws: WebSocket | null = null;
    /** Shared in-flight connection — concurrent ensureSocket callers all
     * await this single promise instead of polling. */
    private connectionPromise: Promise<WebSocket> | null = null;
    private reconnectAttempts = 0;
    private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    private pingTimer: ReturnType<typeof setInterval> | null = null;
    private nextReqId = 1;
    private pendingRequests = new Map<number, TPendingRequest>();
    private quoteStreams = new Map<string, TQuoteStream>();
    private proposalSubscription: TProposalSubscription | null = null;
    private chartDataPromise: Promise<AccumulatorChartData | undefined> | null = null;
    private closed = false;
    /** Set after the first successful open — resubscribeAll() must only
     * re-arm streams on RE-connections, never on the initial open (on a
     * first connect the subscriptions created while the socket was being
     * established are sent by their own owners right after resolve). */
    private hasConnectedOnce = false;

    // ── Connection lifecycle ──

    private ensureSocket(): Promise<WebSocket> {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) return Promise.resolve(this.ws);
        // A single shared open attempt — every concurrent caller awaits the
        // same connection instead of polling for it.
        if (this.connectionPromise) return this.connectionPromise;
        this.connectionPromise = this.openConnection().finally(() => {
            this.connectionPromise = null;
        });
        return this.connectionPromise;
    }

    private openConnection(): Promise<WebSocket> {
        if (typeof WebSocket === 'undefined') {
            return Promise.reject(new Error('WebSocket is not available in this environment'));
        }
        return new Promise((resolve, reject) => {
            let settled = false;
            let socket: WebSocket;
            try {
                socket = new WebSocket(DERIV_PUBLIC_WS_URL);
            } catch (error) {
                reject(error instanceof Error ? error : new Error(String(error)));
                return;
            }
            const timeout = setTimeout(() => {
                if (settled) return;
                settled = true;
                try { socket.close(); } catch { /* already closing */ }
                this.scheduleReconnect();
                reject(new Error('Accumulators chart feed connection timed out'));
            }, REQUEST_TIMEOUT_MS);
            socket.onopen = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                this.reconnectAttempts = 0;
                this.ws = socket;
                this.startPing();
                // Re-arm everything the socket was carrying before the
                // (re)connection — streams and the proposal subscription
                // are re-requested verbatim, metadata is refetched. Only
                // a RE-connection re-arms: on the first open the pending
                // subscriptions are sent by their own owners right after
                // this promise resolves.
                const isReconnect = this.hasConnectedOnce;
                this.hasConnectedOnce = true;
                if (isReconnect) this.resubscribeAll();
                resolve(socket);
            };
            socket.onmessage = event => this.handleMessage(event);
            socket.onerror = () => {
                if (settled) return;
                settled = true;
                clearTimeout(timeout);
                this.scheduleReconnect();
                reject(new Error('Accumulators chart feed connection failed'));
            };
            socket.onclose = () => {
                this.ws = null;
                this.stopPing();
                // Reject everything in flight — callers retry via the
                // next ensureSocket.
                this.pendingRequests.forEach(pending => {
                    clearTimeout(pending.timer);
                    pending.reject(new Error('Accumulators chart feed connection closed'));
                });
                this.pendingRequests.clear();
                this.scheduleReconnect();
                if (!settled) {
                    settled = true;
                    clearTimeout(timeout);
                    reject(new Error('Accumulators chart feed connection closed'));
                }
            };
        });
    }

    private scheduleReconnect() {
        if (this.closed || this.reconnectTimer) return;
        const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.reconnectAttempts, RECONNECT_MAX_MS);
        this.reconnectAttempts += 1;
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            // Only redial when someone still needs the feed.
            if (this.pendingRequests.size > 0 || this.quoteStreams.size > 0 || this.proposalSubscription) {
                this.ensureSocket().catch(() => { /* the next consumer retries */ });
            }
        }, delay);
    }

    private startPing() {
        this.stopPing();
        this.pingTimer = setInterval(() => {
            this.sendRaw({ ping: 1 }).catch(() => { /* keep-alive is best-effort */ });
        }, PING_INTERVAL_MS);
    }

    private stopPing() {
        if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
        }
    }

    /** Test seam — drops the socket without backoff so tests can force
     * a fresh connection state. */
    resetForTests() {
        this.closed = true;
        this.stopPing();
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.ws) {
            try { this.ws.close(); } catch { /* best-effort */ }
            this.ws = null;
        }
        this.pendingRequests.clear();
        this.quoteStreams.clear();
        this.proposalSubscription = null;
        this.chartDataPromise = null;
        this.connectionPromise = null;
        this.reconnectAttempts = 0;
        this.hasConnectedOnce = false;
        this.closed = false;
    }

    // ── Wire-level send/receive ──

    private sendRaw(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
        return this.ensureSocket().then(socket => new Promise((resolve, reject) => {
            const reqId = this.nextReqId;
            this.nextReqId += 1;
            const timer = setTimeout(() => {
                this.pendingRequests.delete(reqId);
                reject(new Error('Accumulators chart feed request timed out'));
            }, REQUEST_TIMEOUT_MS);
            this.pendingRequests.set(reqId, { resolve, reject, timer });
            try {
                socket.send(JSON.stringify({ ...payload, req_id: reqId }));
            } catch (error) {
                clearTimeout(timer);
                this.pendingRequests.delete(reqId);
                reject(error instanceof Error ? error : new Error(String(error)));
            }
        }));
    }

    private handleMessage(event: { data: unknown }) {
        let data: Record<string, unknown>;
        try {
            data = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
        } catch {
            return;
        }
        const reqId = typeof data.req_id === 'number' ? data.req_id : null;
        const subscriptionId = (data.subscription as { id?: string } | undefined)?.id;

        // A response to an outstanding request (history, proposal first
        // frame, metadata, ping echoes...).
        if (reqId !== null && this.pendingRequests.has(reqId)) {
            const pending = this.pendingRequests.get(reqId)!;
            this.pendingRequests.delete(reqId);
            clearTimeout(pending.timer);
            if (data.error) {
                const error = data.error as { code?: string; message?: string };
                pending.reject(new Error(error.message || error.code || 'Deriv API error'));
            } else {
                pending.resolve(data);
            }
            return;
        }

        // Stream pushes — routed by req_id first, then by subscription id
        // (both identifiers ride every push the API emits).
        const proposalSubscription = this.proposalSubscription;
        if (
            proposalSubscription
            && ((reqId !== null && proposalSubscription.reqId === reqId)
                || (typeof subscriptionId === 'string' && proposalSubscription.subscriptionId === subscriptionId))
        ) {
            if (typeof subscriptionId === 'string') {
                proposalSubscription.subscriptionId = subscriptionId;
            }
            this.handleProposalPush(data as TAccumulatorProposalResponse);
            return;
        }
        for (const stream of this.quoteStreams.values()) {
            if (
                (reqId !== null && stream.reqId === reqId)
                || (typeof subscriptionId === 'string' && stream.subscriptionId === subscriptionId)
            ) {
                if (typeof subscriptionId === 'string') {
                    stream.subscriptionId = subscriptionId;
                }
                this.emitQuote(stream, data);
                return;
            }
        }
    }

    // ── SmartCharts quote surface ──

    /** The standalone app's getQuotes: a ticks_history snapshot. */
    getQuotes(params: { symbol: string; granularity?: number; count?: number; start?: number; end?: number })
        : Promise<Record<string, unknown>> {
        const request: Record<string, unknown> = {
            ticks_history: params.symbol,
            style: params.granularity ? 'candles' : 'ticks',
            count: params.count ?? 1000,
            end: params.end ? String(params.end) : 'latest',
            adjust_start_time: 1,
        };
        if (params.granularity) request.granularity = params.granularity;
        if (params.start) request.start = String(params.start);
        return this.sendRaw(request);
    }

    /**
     * The standalone app's subscribeQuotes: one live server subscription
     * per symbol/granularity pair, fanning pushes out to every consumer
     * as SmartCharts quote objects ({Date, Close, tick, DT} for ticks,
     * the OHLC object for candles).
     */
    subscribeQuotes(
        params: { symbol: string; granularity?: number; style?: string },
        callback: TQuoteCallback,
    ): () => void {
        const key = `${params.symbol}-${params.granularity ?? 0}`;
        let stream = this.quoteStreams.get(key);
        if (stream) {
            // Reuse the live stream and abandon any pending forget.
            if (stream.forgetTimer) {
                clearTimeout(stream.forgetTimer);
                stream.forgetTimer = null;
            }
            stream.consumers.add(callback);
            return () => this.releaseQuoteConsumer(key, callback);
        }

        const reqId = this.nextReqId;
        this.nextReqId += 1;
        stream = {
            request: {
                ticks_history: params.symbol,
                style: params.style || params.granularity ? 'candles' : 'ticks',
                adjust_start_time: 1,
                count: 1,
                end: 'latest',
                subscribe: 1,
                ...(params.granularity ? { granularity: params.granularity } : {}),
            },
            consumers: new Set([callback]),
            subscriptionId: null,
            reqId,
            forgetTimer: null,
        };
        this.quoteStreams.set(key, stream);

        this.ensureSocket()
            .then(socket => {
                // The req_id rides the raw frame; the pending-request map
                // is not used here — the first frame AND the pushes share
                // the req_id and are handled in handleMessage.
                socket.send(JSON.stringify({ ...stream!.request, req_id: reqId }));
            })
            .catch(() => {
                // The reconnect loop re-arms the stream via
                // resubscribeAll; a permanently failed connection simply
                // leaves the chart on its own retry.
            });

        return () => this.releaseQuoteConsumer(key, callback);
    }

    /** The standalone app's unsubscribeQuotes: release one consumer when
     * a callback is given, the whole pair otherwise. The last release
     * lingers QUOTE_FORGET_LINGER_MS before the server forget. */
    unsubscribeQuotes(request?: { symbol?: string; granularity?: number }, callback?: TQuoteCallback) {
        if (!request?.symbol) return;
        const key = `${request.symbol}-${request.granularity ?? 0}`;
        const stream = this.quoteStreams.get(key);
        if (!stream) return;
        if (callback) {
            this.releaseQuoteConsumer(key, callback);
            return;
        }
        stream.consumers.clear();
        this.startQuoteForgetLinger(key, stream);
    }

    private releaseQuoteConsumer(key: string, callback: TQuoteCallback) {
        const stream = this.quoteStreams.get(key);
        if (!stream) return;
        stream.consumers.delete(callback);
        if (stream.consumers.size === 0) this.startQuoteForgetLinger(key, stream);
    }

    private startQuoteForgetLinger(key: string, stream: TQuoteStream) {
        if (stream.forgetTimer) return;
        stream.forgetTimer = setTimeout(() => {
            stream.forgetTimer = null;
            if (stream.consumers.size > 0) return;
            this.quoteStreams.delete(key);
            if (stream.subscriptionId) {
                this.sendRaw({ forget: stream.subscriptionId }).catch(() => { /* best-effort */ });
            }
        }, QUOTE_FORGET_LINGER_MS);
    }

    private emitQuote(stream: TQuoteStream, data: Record<string, unknown>) {
        if (data.error) return;
        const tick = data.tick as { epoch?: number; quote?: number } | undefined;
        const ohlc = data.ohlc as {
            open_time?: number; open?: string; high?: string; low?: string; close?: string;
        } | undefined;
        let quote: Record<string, unknown> | null = null;
        if (tick && typeof tick.epoch === 'number' && typeof tick.quote === 'number') {
            quote = {
                Date: new Date(tick.epoch * 1000).toISOString(),
                Close: tick.quote,
                tick,
                DT: new Date(tick.epoch * 1000),
            };
        } else if (ohlc && typeof ohlc.open_time === 'number') {
            quote = {
                Date: new Date(ohlc.open_time * 1000).toISOString(),
                Open: parseFloat(ohlc.open ?? '0'),
                High: parseFloat(ohlc.high ?? '0'),
                Low: parseFloat(ohlc.low ?? '0'),
                Close: parseFloat(ohlc.close ?? '0'),
                ohlc,
                DT: new Date(ohlc.open_time * 1000),
            };
        }
        if (!quote) return;
        for (const consumer of [...stream.consumers]) {
            try {
                consumer(quote);
            } catch { /* one bad consumer never starves the rest */ }
        }
    }

    // ── ACCU proposal stream (the growing barriers) ──

    /**
     * The accumulator proposal subscription — the exact payload the
     * standalone app sends (underlying_symbol, basis:'stake', growth_rate,
     * optional limit_order.take_profit), with the app's exact
     * delayed-barrier display: the pair shown is the PREVIOUS tick's,
     * because the current spot is judged against those barriers — and
     * hasCrossedBarrier turns the pair red the moment spot touches or
     * crosses either line.
     */
    subscribeAccumulatorProposal(params: AccumulatorProposalParams, callback: TProposalCallback): () => void {
        // One live proposal subscription at a time — a new one replaces
        // the old (the card resubscribes on every parameter change).
        this.releaseProposal();

        const reqId = this.nextReqId;
        this.nextReqId += 1;
        const request: Record<string, unknown> = {
            proposal: 1,
            amount: params.amount,
            basis: 'stake',
            contract_type: 'ACCU',
            currency: params.currency,
            underlying_symbol: params.symbol,
            growth_rate: params.growthRate,
            subscribe: 1,
        };
        if (params.takeProfit && params.takeProfit > 0) {
            request.limit_order = { take_profit: params.takeProfit };
        }

        this.proposalSubscription = {
            reqId,
            subscriptionId: null,
            callback,
            params,
            previousBarriers: null,
        };

        this.ensureSocket()
            .then(socket => {
                socket.send(JSON.stringify({ ...request, req_id: reqId }));
            })
            .catch(() => { /* the reconnect loop re-arms via resubscribeAll */ });

        return () => {
            if (this.proposalSubscription && this.proposalSubscription.reqId === reqId) {
                this.releaseProposal();
            }
        };
    }

    private releaseProposal() {
        const subscription = this.proposalSubscription;
        this.proposalSubscription = null;
        if (subscription?.subscriptionId) {
            this.sendRaw({ forget: subscription.subscriptionId }).catch(() => { /* best-effort */ });
        }
    }

    /** The standalone app's proposal mapping, byte for byte: the mapped
     * info carries the PREVIOUS tick's barrier pair (delayed display)
     * and the cross verdict of the CURRENT spot against it. */
    private handleProposalPush(data: TAccumulatorProposalResponse) {
        const subscription = this.proposalSubscription;
        if (!subscription || data.error) return;
        const proposal = data.proposal;
        if (!proposal) return;
        // Capture the server-side subscription id from the first frame —
        // the forget-on-release needs it.
        if (!subscription.subscriptionId && typeof data.subscription?.id === 'string') {
            subscription.subscriptionId = data.subscription.id;
        }
        const details = proposal.contract_details;
        const newHigh = details?.high_barrier !== undefined ? String(details.high_barrier) : '';
        const newLow = details?.low_barrier !== undefined ? String(details.low_barrier) : '';

        // Delayed barrier display: show the PREVIOUS tick's barriers on
        // the chart. The first time barriers arrive, show them immediately.
        const displayedHigh = subscription.previousBarriers?.high ?? newHigh;
        const displayedLow = subscription.previousBarriers?.low ?? newLow;
        if (newHigh || newLow) {
            subscription.previousBarriers = { high: newHigh, low: newLow };
        }

        // Detect if the current spot has crossed the displayed barriers.
        const spot = Number(proposal.spot);
        const highNum = parseFloat(displayedHigh);
        const lowNum = parseFloat(displayedLow);
        const hasCrossedBarrier = Number.isFinite(spot) && Number.isFinite(highNum) && Number.isFinite(lowNum)
            && (spot >= highNum || spot <= lowNum);

        subscription.callback({
            id: proposal.id ?? '',
            askPrice: proposal.ask_price ?? 0,
            payout: proposal.payout ?? 0,
            longcode: proposal.longcode ?? '',
            minStake: parseFloat(proposal.validation_params?.stake?.min ?? '0'),
            maxPayout: details?.maximum_payout ?? parseFloat(proposal.validation_params?.payout?.max ?? '0'),
            maxTicks: details?.maximum_ticks ?? (proposal.validation_params?.max_ticks ?? 0),
            barrierPercentage: details?.tick_size_barrier_percentage
                ? `±${details.tick_size_barrier_percentage}`
                : '',
            highBarrier: displayedHigh,
            lowBarrier: displayedLow,
            barrierSpotDistance: details?.barrier_spot_distance ?? '',
            hasCrossedBarrier,
        });
    }

    // ── chartData (active_symbols + trading_times) ──

    /**
     * The chartData payload SmartCharts requires at mount — the
     * standalone app's exact shape, from the same connection:
     * `active_symbols: 'brief'` mapped field for field (display-name
     * fallbacks included) and `trading_times: 'today'` flattened into
     * the per-symbol open/close map the chart's internal stores read.
     */
    loadChartData(): Promise<AccumulatorChartData | undefined> {
        if (this.chartDataPromise) return this.chartDataPromise;
        this.chartDataPromise = (async () => {
            const [activeSymbolsResponse, tradingTimesResponse] = await Promise.all([
                this.sendRaw({ active_symbols: 'brief' }),
                this.sendRaw({ trading_times: 'today' }),
            ]);
            const rawSymbols = (activeSymbolsResponse.active_symbols ?? []) as Array<{
                underlying_symbol?: string;
                underlying_symbol_name?: string;
                exchange_is_open?: number;
                is_trading_suspended?: number;
                market?: string;
                pip_size?: number;
                subgroup?: string;
                submarket?: string;
                underlying_symbol_type?: string;
            }>;
            const activeSymbols: AccumulatorChartSymbol[] = rawSymbols.map(symbol => ({
                symbol: symbol.underlying_symbol ?? '',
                display_name: symbol.underlying_symbol_name ?? symbol.underlying_symbol ?? '',
                exchange_is_open: (symbol.exchange_is_open ? 1 : 0) as 0 | 1,
                is_trading_suspended: (symbol.is_trading_suspended ? 1 : 0) as 0 | 1,
                market: symbol.market ?? '',
                market_display_name: getMarketDisplayName(symbol.market ?? ''),
                pip: symbol.pip_size ?? 0.01,
                subgroup: symbol.subgroup ?? '',
                subgroup_display_name: getSubgroupDisplayName(symbol.subgroup ?? ''),
                submarket: symbol.submarket ?? '',
                submarket_display_name: getSubmarketDisplayName(symbol.submarket ?? ''),
                symbol_type: symbol.underlying_symbol_type ?? '',
            }));
            const tradingTimes = this.buildTradingTimesMap(tradingTimesResponse);
            // Ensure every active symbol has a tradingTimes entry — the
            // chart's internal getDelayedMinutes() reads
            // `_tradingTimesMap?.[symbol].delay_amount` unguarded.
            for (const symbol of activeSymbols) {
                if (!tradingTimes[symbol.symbol]) {
                    tradingTimes[symbol.symbol] = {
                        isOpen: symbol.exchange_is_open === 1,
                        openTime: '',
                        closeTime: '',
                    };
                }
            }
            if (activeSymbols.length === 0) return undefined;
            return { tradingTimes, activeSymbols };
        })();
        // A failed metadata load stays retryable — the next mount retries.
        this.chartDataPromise.catch(() => { this.chartDataPromise = null; });
        return this.chartDataPromise;
    }

    /** The standalone app's buildTradingTimesMap, unchanged: every symbol
     * the chart might render needs an entry, otherwise the chart's
     * getDelayedMinutes() throws on undefined.delay_amount. */
    private buildTradingTimesMap(
        response: Record<string, unknown>,
    ): Record<string, { isOpen: boolean; openTime: string; closeTime: string }> {
        const tradingTimes = response.trading_times as {
            markets?: Array<{
                submarkets?: Array<{
                    symbols?: Array<{
                        underlying_symbol?: string;
                        symbol?: string;
                        times: { open: string[]; close: string[] };
                    }>;
                }>;
            }>;
        } | undefined;
        const markets = tradingTimes?.markets;
        const map: Record<string, { isOpen: boolean; openTime: string; closeTime: string }> = {};
        if (!markets) return map;
        const now = new Date();
        const dateStr = now.toISOString().substring(0, 11);
        for (const market of markets) {
            market.submarkets?.forEach(submarket => {
                submarket.symbols?.forEach(symbolObj => {
                    const symbol = symbolObj.underlying_symbol || symbolObj.symbol;
                    const { times } = symbolObj;
                    if (!symbol || !times) return;
                    const { open, close } = times;
                    const isOpenAllDay = open.length === 1 && open[0] === '00:00:00' && close[0] === '23:59:59';
                    const isClosedAllDay = open.length === 1 && open[0] === '--' && close[0] === '--';
                    let isOpen = isOpenAllDay;
                    let openTime = '';
                    let closeTime = '';
                    if (!isClosedAllDay && open.length > 0 && close.length > 0) {
                        openTime = `${dateStr}${open[0]}Z`;
                        closeTime = `${dateStr}${close[0]}Z`;
                        const openDate = new Date(openTime);
                        const closeDate = new Date(closeTime);
                        isOpen = now >= openDate && now < closeDate;
                    }
                    map[symbol] = { isOpen, openTime, closeTime };
                });
            });
        }
        return map;
    }

    // ── Re-arm after a reconnect ──

    private resubscribeAll() {
        // Quote streams: re-request verbatim with their original req_id
        // so pushes keep routing to the same stream object.
        this.quoteStreams.forEach(stream => {
            this.ensureSocket()
                .then(socket => {
                    socket.send(JSON.stringify({ ...stream.request, req_id: stream.reqId }));
                })
                .catch(() => { /* the next failure retries via scheduleReconnect */ });
        });
        // Proposal subscription: re-request and reset the delayed-display
        // state (a fresh stream starts its barrier history anew).
        const subscription = this.proposalSubscription;
        if (subscription) {
            const params = subscription.params;
            this.releaseProposal();
            this.subscribeAccumulatorProposal(params, subscription.callback);
        }
        // Metadata: force a refetch on the new connection.
        this.chartDataPromise = null;
    }
}

/** The lab's shared accumulator chart feed — one connection serves the
 * chart card wherever it is mounted; collapsed cards simply hold no
 * subscriptions. */
let sharedFeed: AccumulatorChartFeed | null = null;

export const getAccumulatorChartFeed = (): AccumulatorChartFeed => {
    if (!sharedFeed) sharedFeed = new AccumulatorChartFeed();
    return sharedFeed;
};

/** Test seam — drops the shared singleton. */
export const resetAccumulatorChartFeedForTests = () => {
    if (sharedFeed) sharedFeed.resetForTests();
    sharedFeed = null;
};

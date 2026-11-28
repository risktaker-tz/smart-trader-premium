import { createQualifiedDigitMonitor, qualifiedDigitBotDefaults } from './qualified-digit-entry';
import { createVolatilityRotationFeed } from './volatility-rotation-feed';

export function createQualifiedDigitRuntime({ getApi, symbols, size, threshold, getPrecision, isCurrent, notify }) {
    const liveMarkets = new Map();
    let lastStatusAt = -Infinity;
    let latestEvent = '';
    const publishStatus = (force = false) => {
        const now = Date.now();
        if (!force && now - lastStatusAt < 1000) return;
        lastStatusAt = now;
        const armed = [];
        for (const [symbol, market] of liveMarkets) {
            for (const [side, entryDigit] of Object.entries(market.armed)) {
                armed.push(symbol + ' ' + (side === 'over' ? 'Over 3' : 'Under 6') +
                    ' · target ' + entryDigit + ' · last ' + market.digits.join(' · '));
            }
        }
        const closest = monitor.closestUnqualified().map(({ symbol, side, digit, percentage, blockers }) =>
            'Near: ' + symbol + ' ' + (side === 'over' ? 'Over 3' : 'Under 6') +
            ' | Digit ' + digit + ' at ' + percentage.toFixed(2) + '% (needs < ' + threshold +
            '%; ' + blockers + ' above or at limit)'
        );
        notify?.(
            'Scanning ' + liveMarkets.size + '/' + symbols.length + ' markets · ' + '1,000 Deriv history ticks per ready market' +
            (liveMarkets.size === 0 ? ' \u00b7 Loading market history' : '') +
            (latestEvent ? '\nEvent: ' + latestEvent : '') +
            (armed.length ? '\n' + armed.join('\n') : '') +
            (closest.length ? '\n' + closest.join('\n') : ''),
            'qualified-digit:scan'
        );
    };
    const reportEvent = message => {
        latestEvent = message;
        notify?.(message);
        publishStatus(true);
    };
    const monitor = createQualifiedDigitMonitor({
        size,
        threshold,
        onTransition({ symbol, side, previous, entry, tick }) {
            const market = liveMarkets.get(symbol);
            if (market) {
                if (entry) market.armed[side] = entry.entryDigit;
                else delete market.armed[side];
            }
            const label = symbol + ' | ' + (side === 'over' ? 'Over 3' : 'Under 6');
            if (!entry) reportEvent(label + ' | Disqualified, entry cleared');
            else if (entry.signal) reportEvent(label + ' | Touch ' + entry.entryDigit + ' | Breakout ' + tick.digit + ' confirmed');
            else if (entry.touched && !previous?.touched) reportEvent(label + ' | Touch ' + entry.entryDigit);
            else if (entry.entryDigit !== previous?.entryDigit) reportEvent(label + ' | Armed for digit ' + entry.entryDigit);
        },
    });
    const feeds = new Map();
    const candidates = new Map();
    let active = true;
    let wake;
    let lastMarket;
    let acceptedCycle;
    let retryTimer;
    let starting = false;
    let feedApi;
    const valid = signal => Date.now() - signal.observedAt <= 3000 && monitor.isCurrent(signal);
    const current = () => active && isCurrent();

    async function start() {
        if (starting || !current()) return;
        starting = true;
        publishStatus();
        try {
            const api = getApi();
            if (feedApi !== api) {
                for (const feed of feeds.values()) feed.stop();
                feedApi = api;
            }
            if (!api) return;
            const isFeedCurrent = () => current() && getApi() === api;
            for (const symbol of symbols) {
                if (!isFeedCurrent()) return;
                if (feeds.has(symbol)) continue;
                const feed = createVolatilityRotationFeed(api, symbol, () => getPrecision(symbol), isFeedCurrent, {
                    size: qualifiedDigitBotDefaults.ticksToAnalyze,
                    seed: history => {
                        monitor.seed(symbol, history);
                        liveMarkets.set(symbol, { digits: history.slice(-2).map(tick => tick.digit), armed: {} });
                        publishStatus(true);
                    },
                    observe: tick => {
                        const market = liveMarkets.get(symbol);
                        if (market) market.digits = [...market.digits.slice(-1), tick.digit];
                        const signals = monitor.observe(symbol, tick);
                        publishStatus();
                        if (signals.length) {
                            candidates.set(symbol, signals.map(signal => ({ ...signal, observedAt: Date.now() })));
                            wake?.();
                        } else if (candidates.has(symbol) && !candidates.get(symbol).some(valid)) {
                            candidates.delete(symbol);
                        }
                    },
                    invalidate: () => {
                        monitor.invalidate(symbol);
                        liveMarkets.delete(symbol);
                        candidates.delete(symbol);
                        if (feeds.get(symbol) === feed) feeds.delete(symbol);
                        if (current()) publishStatus(true);
                    },
                });
                feeds.set(symbol, feed);
                await feed.start();
            }
        } finally {
            starting = false;
            if (current()) retryTimer = setTimeout(start, 5000);
        }
    }

    return {
        start,
        isCurrent: current,
        isConnected: () => Boolean(current() && getApi()),
        async next() {
            if (!current()) return null;
            const find = () => {
                for (const [symbol, signals] of candidates) {
                    const candidate = signals.find(valid);
                    if (symbol !== lastMarket && candidate) return candidate;
                }
                return null;
            };
            if (!find()) await new Promise(resolve => {
                const timer = setTimeout(() => wake?.(), 1000);
                wake = () => {
                    clearTimeout(timer);
                    wake = undefined;
                    resolve();
                };
            });
            return current() ? find() : null;
        },
        confirmCycle({ symbol, side }) {
            acceptedCycle = { symbol, side };
        },
        canContinueCycle({ symbol, side }) {
            return acceptedCycle?.symbol === symbol && acceptedCycle.side === side;
        },
        consume(candidate) {
            if (acceptedCycle) return false;
            const signals = candidates.get(candidate.symbol);
            if (!current() || !feedApi || getApi() !== feedApi || candidate.symbol === lastMarket ||
                !signals?.some(signal => signal.epoch === candidate.epoch && signal.side === candidate.side &&
                    valid(signal))) return false;
            candidates.delete(candidate.symbol);
            return true;
        },
        reportEvent,
        complete(symbol) {
            acceptedCycle = undefined;
            lastMarket = symbol;
            candidates.clear();
            monitor.clearEntries();
            for (const market of liveMarkets.values()) market.armed = {};
            reportEvent(symbol + ' | Cycle complete · scanning for the next market');
        },
        stop() {
            active = false;
            clearTimeout(retryTimer);
            wake?.();
            for (const feed of feeds.values()) feed.stop();
            feeds.clear();
            notify?.('Over/Under market scan stopped', 'qualified-digit:scan');
        },
    };
}

export function validateQualifiedDigitSettings(config) {
    const { threshold, ticksToAnalyze, maxNormalTrades } = { ...qualifiedDigitBotDefaults, ...config };
    if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 100 ||
        !Number.isInteger(ticksToAnalyze) || ticksToAnalyze < 1 || ticksToAnalyze > 1000 ||
        !Number.isInteger(maxNormalTrades) || maxNormalTrades < 1) {
        throw new RangeError('Invalid Over/Under strategy settings.');
    }
    return { threshold, ticksToAnalyze, maxNormalTrades };
}

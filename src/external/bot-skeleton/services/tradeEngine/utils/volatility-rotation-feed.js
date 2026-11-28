export function createVolatilityRotationFeed(api, symbol, getPrecision, isCurrent, historyWindow) {
    let subscriptionId;
    let active = true;
    let sample = { symbol, epoch: 0, pair: [] };
    let waiter;
    let silenceTimer;
    const socket = api.connection;

    const forget = id => {
        if (id && socket.readyState === 1) void api.forget(id).catch(() => {});
    };
    const stop = () => {
        if (!active) return;
        active = false;
        clearTimeout(silenceTimer);
        listener.unsubscribe();
        socket.removeEventListener('close', stop);
        waiter?.(false);
        historyWindow?.invalidate();
        forget(subscriptionId);
    };
    const armSilenceTimeout = () => {
        if (!historyWindow) return;
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(stop, 15000);
    };
    const accept = data => {
        if (!active || !isCurrent() || data?.msg_type !== 'tick' || !subscriptionId) return;
        const tick = data.tick;
        if (tick?.symbol !== symbol || (data.subscription?.id || tick.id) !== subscriptionId) return;
        const epoch = Number(tick.epoch);
        const quote = Number(tick.quote);
        const precision = tick.pip_size ?? getPrecision();
        if (
            !Number.isFinite(epoch) ||
            epoch <= sample.epoch ||
            tick.quote == null ||
            !Number.isFinite(quote) ||
            !Number.isInteger(precision) ||
            precision < 0 ||
            precision > 20
        ) return;

        const digit = Number(quote.toFixed(precision).slice(-1));
        sample = { symbol, epoch, digit, pair: [...sample.pair.slice(-1), digit] };
        armSilenceTimeout();
        historyWindow?.observe({ digit, epoch });
        waiter?.(true);
    };
    const listener = api.onMessage().subscribe(({ data }) => accept(data));
    socket.addEventListener('close', stop);

    return {
        async start() {
            try {
                const data = await api.send(historyWindow
                    ? { ticks_history: symbol, count: historyWindow.size, end: 'latest', style: 'ticks', subscribe: 1 }
                    : { ticks: symbol, subscribe: 1 });
                const id = data?.subscription?.id || data?.tick?.id;
                if (!active || !isCurrent()) {
                    forget(id);
                    stop();
                    return false;
                }
                subscriptionId = id;
                if (data?.error || !id || (historyWindow ? data.echo_req?.ticks_history !== symbol : data.tick?.symbol !== symbol)) {
                    stop();
                    return false;
                }
                if (historyWindow) {
                    const { times, prices } = data.history ?? {};
                    const precision = data.pip_size ?? getPrecision();
                    if (!Array.isArray(times) || !Array.isArray(prices) || times.length !== historyWindow.size || times.length !== prices.length ||
                        !Number.isInteger(precision) || precision < 0 || precision > 20) {
                        stop();
                        return false;
                    }
                    const history = times.map((time, index) => ({
                        epoch: Number(time),
                        digit: prices[index] == null || !Number.isFinite(Number(prices[index])) ? NaN : Number(Number(prices[index]).toFixed(precision).slice(-1)),
                    }));
                    if (history.some(({ epoch, digit }, index) =>
                        !Number.isFinite(epoch) || epoch <= (history[index - 1]?.epoch ?? 0) || !Number.isInteger(digit))) {
                        stop();
                        return false;
                    }
                    historyWindow.seed(history);
                    sample = { ...sample, epoch: history.at(-1)?.epoch || 0 };
                }
                armSilenceTimeout();
                // The acknowledgement establishes ownership, but only subsequent
                // live events participate in the breakout.
                return true;
            } catch {
                stop();
                return false;
            }
        },
        read: () => active && isCurrent() ? sample : { symbol, epoch: 0, pair: [] },
        wait(epoch) {
            if (!active || !isCurrent()) return Promise.resolve(false);
            if (sample.epoch > epoch) return Promise.resolve(true);
            return new Promise(resolve => {
                const timer = setTimeout(stop, 15000);
                waiter = ready => {
                    clearTimeout(timer);
                    waiter = undefined;
                    resolve(ready);
                };
            });
        },
        stop,
    };
}

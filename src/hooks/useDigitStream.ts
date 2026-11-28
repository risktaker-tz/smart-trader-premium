import { useEffect, useRef, useState } from 'react';
import { api_base, analysis_api } from '@/external/bot-skeleton';
import { useStore } from '@/hooks/useStore';
import {
    DIGIT_STREAM_ENSURE_EVENT,
    LIVE_FEED_WATCHDOG_INTERVAL_MS,
    shouldRecoverLiveFeed,
} from '@/utils/live-feed-health';
import { reaction } from 'mobx';

const MAX_DIGIT_HISTORY = 20000;

const getDecimalPlacesFromPipValue = (pip: number): number => {
    if (!Number.isFinite(pip) || pip === 0) return 0;
    const exponential = pip.toExponential();
    const exponentMatch = exponential.match(/e-(\d+)/);
    if (exponentMatch) {
        return Number(exponentMatch[1]);
    }
    const decimalPart = pip.toString().split('.')[1];
    return decimalPart ? decimalPart.length : 0;
};

const normalizeDecimalConfigValue = (value: number | string | undefined | null): number | null => {
    if (value === undefined || value === null) return null;
    const numeric = Number(value);

    if (!Number.isFinite(numeric)) return null;

    if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 10) {
        return numeric;
    }

    if (numeric > 0 && numeric < 1) {
        return getDecimalPlacesFromPipValue(numeric);
    }

    return Math.max(0, Math.floor(numeric));
};

const getDecimalPlacesForSymbol = (symbol?: string): number | null => {
    if (!symbol) return null;

    const pipSizes = api_base?.pip_sizes as Record<string, number | string | undefined> | undefined;
    if (pipSizes) {
        const directMatch = normalizeDecimalConfigValue(pipSizes[symbol]);
        if (directMatch !== null) return directMatch;
    }

    const activeSymbols = (api_base?.active_symbols as Array<Record<string, unknown>>) || [];
    const matchedSymbol = activeSymbols.find(
        item =>
            item?.symbol === symbol ||
            item?.underlying_symbol === symbol ||
            item?.symbol === symbol?.toUpperCase() ||
            item?.underlying_symbol === symbol?.toUpperCase()
    );

    if (matchedSymbol) {
        const pipSizeValue =
            (matchedSymbol.pip_size as number | string | undefined) ??
            (matchedSymbol.pip as number | string | undefined) ??
            (matchedSymbol.decimal_places as number | string | undefined);
        const normalised = normalizeDecimalConfigValue(pipSizeValue);
        if (normalised !== null) return normalised;
    }

    return null;
};

const formatValueWithDecimalPlaces = (
    value: number | string | undefined,
    decimalPlaces: number | null | undefined
): string | null => {
    if (value === null || value === undefined) return null;

    if (decimalPlaces !== null && decimalPlaces !== undefined) {
        const numeric = typeof value === 'number' ? value : Number(value);
        if (Number.isFinite(numeric)) {
            try {
                return numeric.toFixed(decimalPlaces);
            } catch {
                // ignore
            }
        }
    }

    if (typeof value === 'string') {
        return value;
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
        return value.toString();
    }

    return null;
};

const extractDigitFromFormatted = (formatted: string): number | null => {
    for (let index = formatted.length - 1; index >= 0; index--) {
        const character = formatted[index];
        if (/[0-9]/.test(character)) {
            return Number(character);
        }
    }
    return null;
};

// `symbolOverride` pins the stream to an EXPLICIT market (Bubble Lab's
// Histograms section). When provided, the MobX chart_store.symbol reaction is
// SKIPPED — the stream follows the override only and can never silently mix
// another market's ticks into the analysis (§8.3 market-data accuracy).
// Undefined keeps the established chart_store-driven behavior unchanged.
export const useDigitStream = (enabled = true, symbolOverride?: string) => {
    const { chart_store } = useStore() ?? {};
    const [symbol, setSymbol] = useState<string | undefined>(() => symbolOverride ?? chart_store?.symbol);
    const [dataSymbol, setDataSymbol] = useState<string | undefined>();

    const [digits, setDigits] = useState<number[]>([]);
    const [quotes, setQuotes] = useState<number[]>([]);
    const [latestDigit, setLatestDigit] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [decimalPlaces, setDecimalPlaces] = useState<number | null>(null);
    const [recoveryRevision, setRecoveryRevision] = useState(0);
    const subscriptionIdRef = useRef<string | null>(null);
    const messageSubscriptionRef = useRef<{ unsubscribe?: () => void } | null>(null);
    const latestEpochRef = useRef<number | null>(null);
    const decimalPlacesRef = useRef<number | null>(null);
    const isSubscribingRef = useRef<boolean>(false);
    const currentSymbolRef = useRef<string | null | undefined>(null);
    const lastLiveTickAtRef = useRef(0);
    const recoveryPendingRef = useRef(false);

    useEffect(() => {
        if (!chart_store || symbolOverride !== undefined) return;
        return reaction(
            () => chart_store.symbol,
            nextSymbol => setSymbol(nextSymbol || undefined),
            { fireImmediately: true },
        );
    }, [chart_store, symbolOverride]);

    // Explicit override: the symbol state follows the override's identity;
    // the [enabled, recoveryRevision, symbol] data effect below handles the
    // teardown + re-subscription exactly like any other symbol change.
    useEffect(() => {
        if (symbolOverride === undefined) return;
        setSymbol(symbolOverride || undefined);
    }, [symbolOverride]);

    useEffect(() => {
        let isMounted = true;
        let retryTimer: number | null = null;
        recoveryPendingRef.current = false;

        const requestRecovery = (force = false) => {
            if (!isMounted || !enabled || !symbol || recoveryPendingRef.current) return;
            if (!force && !shouldRecoverLiveFeed(true, lastLiveTickAtRef.current)) return;
            recoveryPendingRef.current = true;
            lastLiveTickAtRef.current = Date.now();
            setRecoveryRevision(revision => revision + 1);
        };

        const resetState = () => {
            setDataSymbol(undefined);
            setDigits([]);
            setQuotes([]);
            setLatestDigit(null);
            setDecimalPlaces(null);
            latestEpochRef.current = null;
            decimalPlacesRef.current = null;
            lastLiveTickAtRef.current = 0;
        };

        const cleanupSubscription = async () => {
            isSubscribingRef.current = false;
            if (messageSubscriptionRef.current) {
                messageSubscriptionRef.current.unsubscribe?.();
                messageSubscriptionRef.current = null;
            }
            const subscriptionId = subscriptionIdRef.current;
            subscriptionIdRef.current = null;

            if (subscriptionId && analysis_api?.api?.forget) {
                try {
                    await analysis_api.api.forget(subscriptionId);
                } catch (_e) {
                    // ignore cleanup errors
                }
            }
        };

        const appendTick = (digit: number, quoteValue: number) => {
            setDataSymbol(prev => prev === symbol ? prev : symbol);
            setDigits(prev => {
                const next = [...prev, digit];
                if (next.length > MAX_DIGIT_HISTORY) {
                    next.shift();
                }
                return next;
            });
            setQuotes(prev => {
                const next = [...prev, quoteValue];
                if (next.length > MAX_DIGIT_HISTORY) {
                    next.shift();
                }
                return next;
            });
            setLatestDigit(digit);
        };

        const processTick = (tick?: { epoch?: number; quote?: number | string; pip_size?: number }) => {
            if (!tick) return;
            const { epoch, quote, pip_size } = tick;
            const tickDecimalPlaces = normalizeDecimalConfigValue(pip_size);
            if (tickDecimalPlaces !== null) {
                decimalPlacesRef.current = tickDecimalPlaces;
                setDecimalPlaces(prev => prev === tickDecimalPlaces ? prev : tickDecimalPlaces);
            }

            const formattedQuote = formatValueWithDecimalPlaces(quote, decimalPlacesRef.current);
            if (!formattedQuote) return;
            const digit = extractDigitFromFormatted(formattedQuote);
            if (digit === null) return;
            const numericQuote = Number(formattedQuote);
            if (!Number.isFinite(numericQuote)) return;

            const epochNumber = typeof epoch === 'string' ? Number(epoch) : epoch ?? null;
            if (epochNumber && latestEpochRef.current && epochNumber <= latestEpochRef.current) {
                return;
            }
            if (epochNumber) {
                latestEpochRef.current = epochNumber;
            }

            lastLiveTickAtRef.current = Date.now();
            setError(null);
            appendTick(digit, numericQuote);
        };

        const subscribeToTicks = async () => {
            if (!analysis_api.api) return;

            // Prevent concurrent subscriptions
            if (isSubscribingRef.current) {
                return;
            }

            // Check if we're already subscribed to this symbol
            if (currentSymbolRef.current === symbol && subscriptionIdRef.current) {
                return;
            }

            isSubscribingRef.current = true;
            currentSymbolRef.current = symbol;

            try {
                const response = await analysis_api.api.send({ ticks: symbol, subscribe: 1 });

                if (!isMounted) {
                    isSubscribingRef.current = false;
                    return;
                }

                // Handle AlreadySubscribed error gracefully
                if ((response as any)?.error) {
                    const error = (response as any).error;
                    // If already subscribed, try to get the subscription ID from the response
                    if (error?.code === 'AlreadySubscribed' || error?.message?.includes('already subscribed')) {
                        // Try to continue with existing subscription
                        const existingSubscriptionId = (response as any)?.subscription?.id;
                        if (existingSubscriptionId) {
                            subscriptionIdRef.current = existingSubscriptionId;
                            processTick((response as any)?.tick);
                            isSubscribingRef.current = false;

                            // Set up message subscription if not already set
                            if (!messageSubscriptionRef.current) {
                                messageSubscriptionRef.current = analysis_api.api
                                    .onMessage()
                                    ?.subscribe(({ data }: { data: any }) => {
                                        if (!isMounted) return;

                                        if (data?.error) {
                                            setError(data.error.message ?? 'Digit stream error');
                                            return;
                                        }

                                        if (data?.msg_type !== 'tick' || data.tick?.symbol !== symbol) return;

                                        if (
                                            subscriptionIdRef.current &&
                                            data?.subscription?.id &&
                                            data.subscription.id !== subscriptionIdRef.current
                                        ) {
                                            return;
                                        }

                                        processTick(data.tick);
                                    });
                            }
                            return;
                        }
                    }
                    // For other errors, throw to be handled by caller
                    throw error;
                }

                subscriptionIdRef.current = (response as any)?.subscription?.id ?? null;
                processTick((response as any)?.tick);

                messageSubscriptionRef.current = analysis_api.api
                    .onMessage()
                    ?.subscribe(({ data }: { data: any }) => {
                        if (!isMounted) return;

                        if (data?.error) {
                            setError(data.error.message ?? 'Digit stream error');
                            return;
                        }

                        if (data?.msg_type !== 'tick' || data.tick?.symbol !== symbol) return;

                        if (
                            subscriptionIdRef.current &&
                            data?.subscription?.id &&
                            data.subscription.id !== subscriptionIdRef.current
                        ) {
                            return;
                        }

                        processTick(data.tick);
                    });
            } catch (err: any) {
                // Handle AlreadySubscribed errors gracefully
                if (err?.code === 'AlreadySubscribed' || err?.message?.includes('already subscribed')) {
                    // Clean up and retry after a brief delay
                    await cleanupSubscription();
                    if (isMounted && currentSymbolRef.current === symbol) {
                        // Retry subscription after cleanup
                        setTimeout(async () => {
                            if (isMounted && currentSymbolRef.current === symbol && !isSubscribingRef.current) {
                                await subscribeToTicks();
                            }
                        }, 100);
                    }
                    return;
                }
                throw err;
            } finally {
                isSubscribingRef.current = false;
            }
        };

        if (!enabled) {
            currentSymbolRef.current = null;
            resetState();
            setIsLoading(false);
            setError(null);
            return () => {
                isMounted = false;
                cleanupSubscription();
            };
        }

        if (!symbol) {
            currentSymbolRef.current = null;
            resetState();
            setIsLoading(false);
            setError(null);
            return () => {
                isMounted = false;
                cleanupSubscription();
            };
        }

        // Update current symbol reference
        currentSymbolRef.current = symbol;

        const decimalPlaces = getDecimalPlacesForSymbol(symbol);
        decimalPlacesRef.current = decimalPlaces;
        setDecimalPlaces(decimalPlaces);

        if (decimalPlaces === null) {
            // Try to get it from history/ticks later, don't fail immediately if just config is missing
            // But for now, let's keep existing behavior but maybe allow loading?
            // The original code returned error. Let's stick to it but maybe we can be more lenient?
            // Actually, if getDecimalPlacesForSymbol returns null, it means it's not in api_base.
            // But we might get it from history.
            // Let's NOT return error immediately if we can fetch history.
        }

        // If we have it, good. If not, we'll try history.

        lastLiveTickAtRef.current = Date.now();
        setIsLoading(true);
        setError(null);

        const requestHistory = async () => {
            try {
                // Ensure cleanup completes before starting new subscription
                await cleanupSubscription();

                // Check if still mounted and symbol hasn't changed
                if (!isMounted || currentSymbolRef.current !== symbol) {
                    return;
                }

                await analysis_api.init(analysis_api.api?.connection?.readyState !== 1);
                if (!analysis_api.api) {
                    throw new Error('Analysis API unavailable');
                }

                const historyResponse = await analysis_api.api.send({
                    ticks_history: symbol,
                    end: 'latest',
                    style: 'ticks',
                    count: MAX_DIGIT_HISTORY,
                    adjust_start_time: 1,
                });

                if (!isMounted || currentSymbolRef.current !== symbol) return;

                if ((historyResponse as any)?.error) {
                    throw (historyResponse as any).error;
                }

                const history = (historyResponse as any)?.history;

                const historyPip = normalizeDecimalConfigValue(history?.pip_size);
                if (historyPip !== null) {
                    decimalPlacesRef.current = historyPip;
                    setDecimalPlaces(prev => prev === historyPip ? prev : historyPip);
                }

                const prices: (number | string)[] = history?.prices ?? [];
                const times: (number | string)[] = history?.times ?? [];

                const digitsFromHistory: number[] = [];
                const quotesFromHistory: number[] = [];

                prices.forEach(price => {
                    const formatted = formatValueWithDecimalPlaces(price, decimalPlacesRef.current);
                    if (!formatted) return;
                    const digit = extractDigitFromFormatted(formatted);
                    if (digit === null) return;
                    const numericQuote = Number(formatted);
                    if (!Number.isFinite(numericQuote)) return;
                    digitsFromHistory.push(digit);
                    quotesFromHistory.push(numericQuote);
                });

                const truncatedDigits = digitsFromHistory.slice(-MAX_DIGIT_HISTORY);
                const truncatedQuotes = quotesFromHistory.slice(-MAX_DIGIT_HISTORY);
                setDataSymbol(symbol);
                setDigits(truncatedDigits);
                setQuotes(truncatedQuotes);
                setLatestDigit(truncatedDigits.length ? truncatedDigits[truncatedDigits.length - 1] : null);

                const lastEpochRaw = times.slice(-1)?.[0];
                latestEpochRef.current =
                    typeof lastEpochRaw === 'string' ? Number(lastEpochRaw) : (lastEpochRaw as number | null);
                lastLiveTickAtRef.current = Date.now();

                // Empty history is normal in Deriv - don't treat as error
                // Continue to subscribe to live ticks even with empty history
                setIsLoading(false);

                // Only subscribe if symbol hasn't changed
                if (isMounted && currentSymbolRef.current === symbol) {
                    await subscribeToTicks();
                }
            } catch (err: any) {
                if (!isMounted || currentSymbolRef.current !== symbol) return;
                setIsLoading(false);
                const message = err?.message || err?.error?.message;
                // Only set error for actual API errors, not empty data
                if (err?.code === 'MarketIsClosed' || err?.error?.code === 'MarketIsClosed') {
                    setError('Market is closed');
                    resetState();
                    retryTimer = window.setTimeout(() => requestRecovery(true), 30_000);
                } else if (err?.code === 'AlreadySubscribed' || err?.error?.code === 'AlreadySubscribed' || message?.includes('already subscribed')) {
                    // AlreadySubscribed is not a fatal error - try to continue
                    setError(null);
                    // Try to subscribe anyway - the subscription might still work
                    if (isMounted && currentSymbolRef.current === symbol) {
                        await subscribeToTicks();
                    }
                } else {
                    // Only set error for real errors
                    setError(message ?? 'Failed to load digit stats');
                    retryTimer = window.setTimeout(() => requestRecovery(true), 3_000);
                }
            }
        };

        requestHistory();

        const watchdog = window.setInterval(() => requestRecovery(false), LIVE_FEED_WATCHDOG_INTERVAL_MS);
        // Start/Stop asks us to ensure liveness, not reload healthy history.
        // A forced restart drops the tick listener and re-fetches 20,000
        // history ticks before subscribing to live updates on every click.
        const ensureLive = () => requestRecovery(false);
        const recoverIfStale = () => requestRecovery(false);
        const recoverWhenVisible = () => {
            if (document.visibilityState === 'visible') recoverIfStale();
        };
        window.addEventListener(DIGIT_STREAM_ENSURE_EVENT, ensureLive);
        window.addEventListener('online', recoverIfStale);
        window.addEventListener('focus', recoverIfStale);
        document.addEventListener('visibilitychange', recoverWhenVisible);

        return () => {
            isMounted = false;
            if (retryTimer !== null) window.clearTimeout(retryTimer);
            window.clearInterval(watchdog);
            window.removeEventListener(DIGIT_STREAM_ENSURE_EVENT, ensureLive);
            window.removeEventListener('online', recoverIfStale);
            window.removeEventListener('focus', recoverIfStale);
            document.removeEventListener('visibilitychange', recoverWhenVisible);
            currentSymbolRef.current = null;
            cleanupSubscription();
        };
    }, [enabled, recoveryRevision, symbol]);

    return {
        symbol: dataSymbol,
        digits,
        quotes,
        latestDigit,
        isLoading,
        error,
        decimalPlaces,
    };
};

export default useDigitStream;

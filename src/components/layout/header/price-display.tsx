import { useEffect, useState, useRef } from 'react';
import { observer } from 'mobx-react-lite';
import { useApiBase } from '@/hooks/useApiBase';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton';
import price_display_api from '@/external/bot-skeleton/services/api/price-display-api';
import { TicksHistoryResponse, TicksStreamRequest } from '@deriv/api-types';
import RectangleSkeleton from '@/components/loader/rectangle-skeleton';
import { historyToTicks } from '@/external/bot-skeleton/utils/binary-utils';
import './price-display.scss';

type TSubscription = {
    [key: string]: null | {
        unsubscribe?: () => void;
    };
};

const subscriptions: TSubscription = {};

const PriceDisplay = observer(() => {
    const { isAuthorized } = useApiBase();
    const { chart_store } = useStore() ?? {};
    const [currentPrice, setCurrentPrice] = useState<number | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [formattedPrice, setFormattedPrice] = useState<string>('');
    const [animationKey, setAnimationKey] = useState(0);
    const [isTransitioning, setIsTransitioning] = useState(false);
    const [outgoingPrice, setOutgoingPrice] = useState<string>('');
    const chartSubscriptionIdRef = useRef<string | null>(null);
    const symbolRef = useRef<string | null>(null);
    const isLoadingRef = useRef<boolean>(false);
    const lastUpdateTimeRef = useRef<number>(0);
    const subscriptionCheckIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const formattedPriceRef = useRef<string>('');
    // Tags each in-flight subscription with its target symbol — prevents stale
    // ticks from a dying old subscription from overwriting the new market's price.
    const activeSubSymbolRef = useRef<string | null>(null);

    // Get symbol from chart_store (already synced with workspace)
    const symbol = chart_store?.symbol;

    // Get decimal places for formatting from pip_size (like chart does)
    const getDecimalPlaces = (sym: string): number | null => {
        if (!sym || !api_base?.pip_sizes) return null;
        const decimal_places = (api_base.pip_sizes as Record<string, number>)[sym];
        if (decimal_places !== undefined) return decimal_places;

        const active_symbol = api_base.active_symbols?.find((item: any) => {
            const code = item.underlying_symbol || item.symbol;
            return code === sym;
        }) as any;
        const pip = active_symbol?.pip || active_symbol?.pip_size;
        if (!pip) return null;

        const exponential = Number(pip).toExponential();
        const exponent_match = exponential.match(/e-(\d+)$/);
        const precision = exponent_match ? Number(exponent_match[1]) : 0;
        return Number.isFinite(precision) ? precision : null;
    };

    // Format price exactly like chart - NO commas, full decimal
    const formatPrice = (price: number, sym: string): string | null => {
        const decimal_places = getDecimalPlaces(sym);
        if (decimal_places === null) return null;
        return price.toFixed(decimal_places);
    };

    // Split price string to separate last digit (can be in decimal part)
    const splitPriceForAnimation = (priceStr: string): { before: string; last: string } => {
        for (let i = priceStr.length - 1; i >= 0; i--) {
            if (/\d/.test(priceStr[i])) {
                return {
                    before: priceStr.substring(0, i),
                    last: priceStr.substring(i),
                };
            }
        }
        return { before: priceStr, last: '' };
    };

    // Fire-and-forget: tell server to stop sending ticks for old subscription.
    // Never awaited — we tag subscriptions via activeSubSymbolRef instead.
    const forgetStream = (subscription_id: string | null) => {
        if (subscription_id && price_display_api?.api) {
            price_display_api.api.forget(subscription_id).catch(() => {});
        }
    };

    // Subscribe to ticks — plain async function, no useCallback wrapper.
    // useCallback added unnecessary dep-tracking overhead that slowed cycling.
    const requestSubscribe = async (req: TicksStreamRequest, targetSymbol: string) => {
        if (!price_display_api?.api) {
            try {
                await price_display_api.init();
            } catch (e) {
                setIsLoading(false);
                isLoadingRef.current = false;
                return;
            }
        }

        try {
            // Remove local listener immediately (no network). Fire-and-forget the WS forget.
            const oldSubId = chartSubscriptionIdRef.current;
            if (oldSubId) {
                if (subscriptions[oldSubId]) {
                    subscriptions[oldSubId]?.unsubscribe?.();
                    delete subscriptions[oldSubId];
                }
                forgetStream(oldSubId);
            }

            // Tag this subscription
            activeSubSymbolRef.current = targetSymbol;

            const history = await price_display_api.api.send(req);

            // If symbol changed again while we awaited, discard entirely
            if (activeSubSymbolRef.current !== targetSymbol) return;

            if (history?.subscription?.id) {
                chartSubscriptionIdRef.current = history.subscription.id;
            }

            if (history?.history) {
                const ticks = historyToTicks(history.history);
                if (ticks && ticks.length > 0) {
                    const lastTick = ticks[ticks.length - 1];
                    if (lastTick && lastTick.quote !== undefined) {
                        const price = Number(lastTick.quote);
                        if (!isNaN(price)) {
                            setCurrentPrice(price);
                            setIsLoading(false);
                            isLoadingRef.current = false;
                            lastUpdateTimeRef.current = Date.now();
                        }
                    }
                }
            }

            if (req.subscribe === 1 && price_display_api.api.onMessage && history?.subscription?.id) {
                subscriptions[history.subscription.id] = price_display_api.api
                    .onMessage()
                    ?.subscribe(({ data }: { data: TicksHistoryResponse }) => {
                        if (data?.msg_type === 'tick' && data?.tick) {
                            const tick = data.tick as any;
                            // Only accept ticks for the symbol THIS subscription was made for
                            if (
                                tick?.symbol === activeSubSymbolRef.current &&
                                tick?.quote !== undefined
                            ) {
                                const price = Number(tick.quote);
                                if (!isNaN(price)) {
                                    setCurrentPrice(price);
                                    setIsLoading(false);
                                    isLoadingRef.current = false;
                                    lastUpdateTimeRef.current = Date.now();
                                }
                            }
                        }
                    });
            }
        } catch (e: any) {
            if (activeSubSymbolRef.current !== targetSymbol) return;

            if (e?.error?.code === 'MarketIsClosed') {
                setIsLoading(false);
                setCurrentPrice(null);
                isLoadingRef.current = false;
                return;
            } else {
                setIsLoading(false);
                setCurrentPrice(null);
                isLoadingRef.current = false;
            }
        }
    };

    // Subscribe to ticks when symbol changes
    useEffect(() => {
        // Note: isBotRunning intentionally excluded — the price tag must keep its
        // tick subscription alive during bot execution. It uses its own independent
        // WebSocket (price_display_api), separate from the trade engine's api_base.
        if (!isAuthorized || !symbol) {
            setCurrentPrice(null);
            setIsLoading(false);
            forgetStream(chartSubscriptionIdRef.current);
            chartSubscriptionIdRef.current = null;
            symbolRef.current = null;
            activeSubSymbolRef.current = null;
            if (subscriptionCheckIntervalRef.current) {
                clearInterval(subscriptionCheckIntervalRef.current);
                subscriptionCheckIntervalRef.current = null;
            }
            return;
        }

        // Only subscribe if symbol actually changed
        if (symbolRef.current === symbol && chartSubscriptionIdRef.current) {
            return;
        }

        // Market cycling: snapshot old price for crossfade, skip skeleton
        const cycling = symbolRef.current !== null && symbolRef.current !== symbol;
        if (cycling && formattedPriceRef.current) {
            setOutgoingPrice(formattedPriceRef.current);
            setIsTransitioning(true);
        }

        symbolRef.current = symbol;
        setIsLoading(!cycling);
        isLoadingRef.current = !cycling;
        lastUpdateTimeRef.current = Date.now();

        const request = {
            ticks_history: symbol,
            subscribe: 1,
            end: 'latest',
            count: 1,
            style: 'ticks',
        } as unknown as TicksStreamRequest;

        requestSubscribe(request, symbol);

        // A reconnect creates a new independent quote API instance, so the old
        // subscription ID cannot be reused. Re-subscribe immediately instead of
        // leaving the header stale until the periodic health check runs.
        const unsubscribeReconnect = price_display_api.subscribeReconnect(() => {
            if (symbolRef.current !== symbol) return;
            chartSubscriptionIdRef.current = null;
            requestSubscribe(request, symbol);
        });

        // Health check interval
        if (subscriptionCheckIntervalRef.current) {
            clearInterval(subscriptionCheckIntervalRef.current);
        }
        subscriptionCheckIntervalRef.current = setInterval(() => {
            const timeSinceLastUpdate = Date.now() - lastUpdateTimeRef.current;
            if (
                chartSubscriptionIdRef.current &&
                symbolRef.current === symbol &&
                timeSinceLastUpdate > 20000 &&
                lastUpdateTimeRef.current > 0
            ) {
                const resubRequest = {
                    ticks_history: symbol,
                    subscribe: 1,
                    end: 'latest',
                    count: 1,
                    style: 'ticks',
                } as unknown as TicksStreamRequest;
                requestSubscribe(resubRequest, symbol);
            }
        }, 15000);

        return () => {
            unsubscribeReconnect();
            if (subscriptionCheckIntervalRef.current) {
                clearInterval(subscriptionCheckIntervalRef.current);
                subscriptionCheckIntervalRef.current = null;
            }
            const currentSubscriptionId = chartSubscriptionIdRef.current;
            if (currentSubscriptionId) {
                forgetStream(currentSubscriptionId);
                if (subscriptions[currentSubscriptionId]) {
                    subscriptions[currentSubscriptionId]?.unsubscribe?.();
                    delete subscriptions[currentSubscriptionId];
                }
            }
            chartSubscriptionIdRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAuthorized, symbol]);

    // Format price when it updates — also clears transition in the same render cycle
    // (single useEffect instead of two separate ones to minimize renders)
    useEffect(() => {
        if (currentPrice !== null && symbol) {
            const formatted = formatPrice(currentPrice, symbol);
            if (formatted !== null) {
                setFormattedPrice(formatted);
                formattedPriceRef.current = formatted;
                setAnimationKey(prev => prev + 1);
                // Clear transition when the NEW market's price is confirmed ready.
                // symbolRef.current === symbol ensures this isn't a stale old-subscription tick.
                if (isTransitioning && symbolRef.current === symbol) {
                    setIsTransitioning(false);
                    setOutgoingPrice('');
                }
            } else {
                setCurrentPrice(null);
                setFormattedPrice('');
                formattedPriceRef.current = '';
            }
        }
    }, [currentPrice, symbol, isTransitioning]);

    if (!isAuthorized || !symbol) {
        return null;
    }

    if (getDecimalPlaces(symbol) === null) {
        return null;
    }

    // ── Market cycling crossfade ──
    if (isTransitioning && outgoingPrice) {
        const { before: outBefore, last: outLast } = splitPriceForAnimation(outgoingPrice);
        if (formattedPrice && currentPrice !== null) {
            const { before: inBefore, last: inLast } = splitPriceForAnimation(formattedPrice);
            return (
                <div className='price-display price-display--cycling'>
                    <span className='price-display__price price-display__price--outgoing'>
                        {outBefore}
                        <span className='price-display__last-digit'>{outLast}</span>
                    </span>
                    <span className='price-display__price price-display__price--incoming'>
                        {inBefore}
                        <span className='price-display__last-digit' key={`digit-${animationKey}`}>{inLast}</span>
                    </span>
                </div>
            );
        }
        return (
            <div className='price-display price-display--cycling'>
                <span className='price-display__price'>
                    {outBefore}
                    <span className='price-display__last-digit'>{outLast}</span>
                </span>
            </div>
        );
    }

    if (isLoading || currentPrice === null || formattedPrice === '') {
        return (
            <div className='price-display'>
                <RectangleSkeleton width='80px' height='20px' />
            </div>
        );
    }

    const { before, last } = splitPriceForAnimation(formattedPrice);

    return (
        <div className='price-display'>
            <span className='price-display__price'>
                {before}
                <span className='price-display__last-digit' key={`digit-${animationKey}`}>
                    {last}
                </span>
            </span>
        </div>
    );
});

export default PriceDisplay;

import { useCallback, useEffect, useRef, useState } from 'react';
import {
    MobilePaymentsApiError,
    getMobilePaymentsTransactionStatus,
    isMobilePaymentsTransactionTerminal,
    parseMobilePaymentsSseBuffer,
    TMobilePaymentsTransaction,
} from '@/utils/mobile-payments';

export type TMobilePaymentsMonitorTransport = 'idle' | 'streaming' | 'reconnecting' | 'polling';

type TMobilePaymentsMonitorOptions = {
    enabled?: boolean;
    onStatus?: (transaction: TMobilePaymentsTransaction) => void;
    token?: string;
    transactionId?: string;
};

const STREAM_RECONNECT_BASE_MS = 1000;
const STREAM_RECONNECT_MAX_MS = 15000;
const STREAM_MAX_ATTEMPTS = 5; // after this, relaying SSE is not practical → polling
const POLL_FAST_MS = 4000; // spec: poll every 3-5s for the first minute
const POLL_FAST_WINDOW_MS = 60 * 1000;
const POLL_SLOW_MS = 20000; // spec: then slow to 15-30s and rely on Deripay recovery

const isAbortError = (error: unknown) => Boolean(error) && (error as { name?: string })?.name === 'AbortError';

/**
 * Live transaction monitor for Mobile Payments.
 *
 * Per the spec's Transaction Monitor guidance, the SSE stream is preferred
 * (relayed — authenticated and customer-scoped — through our backend), the
 * client reconnects with bounded backoff after the upstream's intentional
 * ~25s close or a `timeout` event, and polling is used only when relaying
 * SSE is not practical. SSE and polling never run at the same time.
 */
export const useMobilePaymentsTransactionMonitor = ({
    enabled = true,
    onStatus,
    token,
    transactionId,
}: TMobilePaymentsMonitorOptions) => {
    const [transport, setTransport] = useState<TMobilePaymentsMonitorTransport>('idle');
    const onStatusRef = useRef(onStatus);
    onStatusRef.current = onStatus;

    const attemptRef = useRef(0);
    const cancelledRef = useRef(false);
    const abortRef = useRef<AbortController | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearTimer = () => {
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    };

    const fetchStatusOnce = useCallback(async () => {
        if (!token || !transactionId) return null;
        try {
            const searchParams = new URLSearchParams({ action: 'transaction', transaction_id: transactionId });
            const response = await fetch(`/api/deripay?${searchParams.toString()}`, {
                headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
            });
            const payload = await response.json().catch(() => null);
            if (!response.ok || payload?.success === false) {
                const apiError = payload?.error || {};
                throw new MobilePaymentsApiError(apiError.message || 'Status check failed.', response.status, apiError.code);
            }
            const transaction = payload?.data as TMobilePaymentsTransaction | undefined;
            if (transaction) onStatusRef.current?.(transaction);
            return transaction || null;
        } catch (error) {
            if (!isAbortError(error)) throw error;
            return null;
        }
    }, [token, transactionId]);

    useEffect(() => {
        if (!enabled || !token || !transactionId) {
            setTransport('idle');
            return undefined;
        }

        cancelledRef.current = false;
        attemptRef.current = 0;

        const schedule = (callback: () => void, delay: number) => {
            clearTimer();
            timerRef.current = setTimeout(() => {
                if (!cancelledRef.current) callback();
            }, delay);
        };

        const emitStatus = (transaction: TMobilePaymentsTransaction) => {
            onStatusRef.current?.(transaction);
        };

        const isTerminal = (transaction: TMobilePaymentsTransaction) => isMobilePaymentsTransactionTerminal(transaction);

        const startPolling = () => {
            if (cancelledRef.current) return;
            setTransport('polling');
            const startedAt = Date.now();

            const pollLoop = async () => {
                if (cancelledRef.current) return;
                try {
                    const transaction = await fetchStatusOnce();
                    if (cancelledRef.current) return;
                    if (transaction && isTerminal(transaction)) return;
                    const elapsed = Date.now() - startedAt;
                    schedule(pollLoop, elapsed < POLL_FAST_WINDOW_MS ? POLL_FAST_MS : POLL_SLOW_MS);
                } catch (error) {
                    if (cancelledRef.current) return;
                    if (
                        error instanceof MobilePaymentsApiError &&
                        error.status >= 400 &&
                        error.status < 500 &&
                        error.status !== 429
                    ) {
                        return; // ownership/input errors stop monitoring (spec)
                    }
                    schedule(pollLoop, POLL_SLOW_MS);
                }
            };

            pollLoop();
        };

        const startStream = async () => {
            if (cancelledRef.current) return;
            const attempt = ++attemptRef.current;
            setTransport(attempt > 1 ? 'reconnecting' : 'streaming');
            const controller = new AbortController();
            abortRef.current = controller;

            try {
                const searchParams = new URLSearchParams({ action: 'monitor', transaction_id: transactionId || '' });
                const response = await fetch(`/api/deripay?${searchParams.toString()}`, {
                    headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
                    signal: controller.signal,
                });

                if (!response.ok) {
                    const payload = await response.json().catch(() => null);
                    const apiError = payload?.error || {};
                    // 4xx ownership/input errors stop monitoring entirely.
                    if (response.status >= 400 && response.status < 500 && response.status !== 429) {
                        emitStatus({
                            id: transactionId || '',
                            status: 'MONITOR_ERROR',
                            statusMessage: apiError.message || 'The live transaction stream is unavailable.',
                        });
                        return;
                    }
                    throw new MobilePaymentsApiError(
                        apiError.message || 'The live transaction stream is unavailable.',
                        response.status,
                        apiError.code
                    );
                }

                const contentType = response.headers.get('content-type') || '';
                if (!contentType.includes('text/event-stream') || !response.body) {
                    // Streaming not practical in this environment → spec polling.
                    startPolling();
                    return;
                }

                setTransport('streaming');
                attemptRef.current = 0;

                const reader = response.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                const handleEvent = (event: string, data: string) => {
                    if (event === 'heartbeat') return; // keep-alive only (spec)
                    if (event === 'status' || event === 'complete') {
                        try {
                            const transaction = JSON.parse(data) as TMobilePaymentsTransaction;
                            emitStatus(transaction);
                            if (event === 'complete' || isTerminal(transaction)) {
                                cancelledRef.current = true;
                                controller.abort();
                                setTransport('idle');
                            }
                        } catch {
                            // Ignore a malformed keep-alive-adjacent record; the
                            // next event or a manual check re-syncs the state.
                        }
                        return;
                    }
                    if (event === 'timeout') {
                        // Spec: reconnect using the same transaction + connection ids.
                        controller.abort();
                        schedule(startStream, STREAM_RECONNECT_BASE_MS);
                        return;
                    }
                    if (event === 'error') {
                        try {
                            const payloadError = JSON.parse(data) as { code?: string; message?: string };
                            emitStatus({
                                id: transactionId || '',
                                status: 'MONITOR_ERROR',
                                statusMessage: payloadError.message || 'The live transaction stream reported an error.',
                            });
                        } catch {
                            // Fall through to the stream end handling below.
                        }
                        cancelledRef.current = true;
                        controller.abort();
                        setTransport('idle');
                    }
                };

                for (;;) {
                    const { done, value } = await reader.read();
                    if (done || cancelledRef.current) break;
                    buffer += decoder.decode(value, { stream: true });
                    const { events, rest } = parseMobilePaymentsSseBuffer(buffer);
                    buffer = rest;
                    for (const item of events) handleEvent(item.event, item.data);
                    if (cancelledRef.current) break;
                }

                controller.abort();
                if (!cancelledRef.current) {
                    // The upstream intentionally closes non-terminal streams
                    // after ~25s — reconnect with bounded backoff (spec).
                    attemptRef.current += 1;
                    if (attemptRef.current > STREAM_MAX_ATTEMPTS) {
                        startPolling();
                    } else {
                        schedule(
                            startStream,
                            Math.min(STREAM_RECONNECT_BASE_MS * 2 ** attemptRef.current, STREAM_RECONNECT_MAX_MS)
                        );
                    }
                }
            } catch (error) {
                if (cancelledRef.current || isAbortError(error)) return;
                attemptRef.current += 1;
                if (attemptRef.current > STREAM_MAX_ATTEMPTS) {
                    startPolling();
                    return;
                }
                schedule(
                    startStream,
                    Math.min(STREAM_RECONNECT_BASE_MS * 2 ** attemptRef.current, STREAM_RECONNECT_MAX_MS)
                );
            }
        };

        startStream();

        return () => {
            cancelledRef.current = true;
            abortRef.current?.abort();
            clearTimer();
            setTransport('idle');
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, token, transactionId]);

    const checkNow = useCallback(async () => {
        clearTimer();
        try {
            return await fetchStatusOnce();
        } catch (error) {
            if (error instanceof MobilePaymentsApiError) throw error;
            throw new MobilePaymentsApiError('Status check failed.', 0, 'MPAY_NETWORK_ERROR');
        }
    }, [fetchStatusOnce]);

    return {
        checkNow,
        transport,
    };
};

/** Convenience helper for reconciling one persisted pending transaction. */
export const fetchMobilePaymentsTransactionOnce = async (token: string, transactionId: string) => {
    const searchParams = new URLSearchParams({ action: 'transaction', transaction_id: transactionId });
    const response = await fetch(`/api/deripay?${searchParams.toString()}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success === false) {
        const apiError = payload?.error || {};
        throw new MobilePaymentsApiError(apiError.message || 'Status check failed.', response.status, apiError.code);
    }
    return (payload?.data as TMobilePaymentsTransaction | undefined) || null;
};

export const getMobilePaymentsStatusKey = (transaction?: TMobilePaymentsTransaction | null) => getMobilePaymentsTransactionStatus(transaction);

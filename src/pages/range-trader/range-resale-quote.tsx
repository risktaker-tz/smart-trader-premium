import { useEffect, useState } from 'react';
import { localize } from '@deriv-com/translations';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';

type BrokerContractUpdate = {
    contract_id?: number | string;
    bid_price?: number | string;
    is_valid_to_sell?: number | boolean;
    is_sold?: number | boolean;
    is_expired?: number | boolean;
    status?: string;
};
type QuoteMessage = {
    error?: unknown;
    subscription?: { id?: string };
    proposal_open_contract?: BrokerContractUpdate;
};
type QuoteSocket = {
    connection: {
        readyState: string | number;
        addEventListener: (type: 'close', callback: () => void) => void;
        removeEventListener: (type: 'close', callback: () => void) => void;
    };
    onMessage: () => { subscribe: (callback: (message: unknown) => void) => { unsubscribe: () => void } };
    send: (request: { proposal_open_contract: 1; contract_id: number; subscribe: 1 }) => Promise<QuoteMessage>;
    forget: (id: string) => Promise<unknown>;
};
type Quote = { offer: number; receivedAt: number };
const MAX_QUOTE_AGE_MS = 15_000;

const RangeResaleQuote = ({ accountId, contractId, stake, currency }: {
    accountId: string | undefined;
    contractId: string;
    stake: number;
    currency?: string;
}) => {
    const [quote, setQuote] = useState<Quote | null>(null);
    const [state, setState] = useState<'waiting' | 'unavailable'>('waiting');

    useEffect(() => {
        setQuote(null);
        setState('waiting');
        const numericId = Number(contractId);
        if (!accountId || !Number.isSafeInteger(numericId) || numericId <= 0) {
            setState('unavailable');
            return;
        }

        let source: QuoteSocket | null = null;
        let cleanup: (() => void) | undefined;
        let expires = 0;
        const release = (reset: boolean) => {
            cleanup?.();
            cleanup = undefined;
            source = null;
            if (reset) {
                setQuote(null);
                setState('waiting');
            }
        };

        const refreshConnection = () => {
            const api = api_base.api as unknown as QuoteSocket | null;
            const ready = api && Number(api.connection.readyState) === WebSocket.OPEN &&
                api_base.is_authorized && api_base.account_id === accountId;
            if (!api || !ready) {
                if (source) release(true);
                return;
            }
            if (source === api) {
                if (expires && Date.now() >= expires) {
                    setQuote(null);
                    setState('unavailable');
                    expires = 0;
                }
                return;
            }
            release(true);
            source = api;
            let disposed = false;
            let socketClosed = false;
            let subscriptionId: string | undefined;
            const accept = (message: QuoteMessage) => {
                if (disposed || (api_base.api as unknown) !== api || api_base.account_id !== accountId) return;
                const update = message.proposal_open_contract;
                if (String(update?.contract_id) !== contractId || !update) return;
                const raw = update.bid_price;
                const bid = raw === undefined || raw === null || raw === '' ? NaN : Number(raw);
                if ((update.is_valid_to_sell !== 1 && update.is_valid_to_sell !== true) ||
                    update.is_sold || update.is_expired ||
                    (update.status && update.status !== 'open') || !Number.isFinite(bid) || bid < 0) {
                    setQuote(null);
                    setState('unavailable');
                    expires = 0;
                    return;
                }
                const receivedAt = Date.now();
                setQuote({ offer: bid, receivedAt });
                expires = receivedAt + MAX_QUOTE_AGE_MS;
            };
            const listener = api.onMessage().subscribe(message => {
                const data = (message as { data?: QuoteMessage }).data;
                if (subscriptionId && data && data.subscription?.id === subscriptionId) accept(data);
            });
            const onClose = () => {
                socketClosed = true;
                release(true);
            };
            api.connection.addEventListener('close', onClose);
            const forget = (id: string) => {
                if (!socketClosed && (api_base.api as unknown) === api && Number(api.connection.readyState) === WebSocket.OPEN) {
                    void Promise.resolve(api.forget(id)).catch(() => undefined);
                }
            };
            cleanup = () => {
                disposed = true;
                listener.unsubscribe();
                api.connection.removeEventListener('close', onClose);
                if (subscriptionId) forget(subscriptionId);
            };
            expires = Date.now() + MAX_QUOTE_AGE_MS;
            void (async () => {
                try {
                    const response = await api.send({ proposal_open_contract: 1, contract_id: numericId, subscribe: 1 });
                    const id = response?.subscription?.id;
                    if (disposed) {
                        if (id) forget(id);
                        return;
                    }
                    if (!response || response.error) {
                        setState('unavailable');
                        return;
                    }
                    subscriptionId = id;
                    accept(response);
                } catch {
                    if (!disposed) setState('unavailable');
                }
            })();
        };
        refreshConnection();
        const timer = window.setInterval(refreshConnection, 1000);
        return () => {
            window.clearInterval(timer);
            release(false);
        };
    }, [accountId, contractId]);

    if (!quote) {
        return <span className='range-resale__status'>
            {state === 'waiting' ? localize('Waiting for offer') : localize('No current resale offer')}
        </span>;
    }
    const format = (value: number) => {
        try {
            if (currency) return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
        } catch {
            return `${value.toFixed(2)} ${currency}`;
        }
        return value.toFixed(2);
    };
    const profit = quote.offer - Number(stake);
    const magnitude = format(Math.abs(profit));
    const neutral = magnitude === format(0);
    const direction = neutral ? '' : profit < 0 ? '−' : '+';
    return (
        <div className='range-resale'>
            <strong>{localize('Offer')} {format(quote.offer)}</strong>
            <span className={neutral ? undefined : profit < 0 ? 'pl-negative' : 'pl-positive'}>
                {localize('Resale P/L')} {direction}{magnitude}
            </span>
            <time dateTime={new Date(quote.receivedAt).toISOString()}>
                {new Date(quote.receivedAt).toLocaleTimeString()}
            </time>
        </div>
    );
};

export default RangeResaleQuote;

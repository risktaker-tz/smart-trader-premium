import { useCallback, useEffect, useState } from 'react';
import { premiumRequest } from '@/utils/premium/api';
import type { TradingLabStakeConfig } from './trading-lab-money-management';

export const riseFallChanged = 'premium-rise-fall-changed';
export const pendingRiseFallStart = 'premium-rise-fall-pending-start';

export type RiseFallStart = {
    action: 'start';
    request_id: string;
    loginid: string;
    is_virtual: boolean;
    symbol: string;
    contract_type: 'CALL' | 'PUT';
    duration: number;
    unit: string;
    force_sync: boolean;
    settings: TradingLabStakeConfig;
};

export async function submitRiseFallStart(input: RiseFallStart) {
    sessionStorage.setItem(pendingRiseFallStart, JSON.stringify(input));
    const result = await premiumRequest<{ id: string; server_owned: boolean }>('/rise-fall', { method: 'POST', body: input });
    if (result.data?.server_owned || [400, 401, 403, 409].includes(result.status)) {
        sessionStorage.removeItem(pendingRiseFallStart);
    }
    window.dispatchEvent(new Event(riseFallChanged));
    return result;
}

type Position = { id: string; broker_contract_id: string; stake: number; expiry_time: string | null };
type Session = {
    id: string; loginid: string; is_virtual: boolean; symbol: string; contract_type: string; currency: string;
    status: string; stop_reason: string | null; current_stake: number; open_contract: Position | null; unresolved: boolean;
};
type Quote = { sell_price: number | null };

export type RiseFallAvailability = { enabled: boolean; demoLogin: string | null };

export function RiseFallLiveTrades({ onAvailability }: { onAvailability: (availability: RiseFallAvailability) => void }) {
    const [rows, setRows] = useState<Session[]>([]);
    const [ready, setReady] = useState(false);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<Record<string, boolean>>({});
    const [quotes, setQuotes] = useState<Record<string, Quote>>({});
    const [pending, setPending] = useState(false);

    const refresh = useCallback(async () => {
        const result = await premiumRequest<{ enabled: boolean; demo_login?: string | null; sessions: Session[] }>('/rise-fall');
        setPending(Boolean(sessionStorage.getItem(pendingRiseFallStart)));
        if (!result.ok || !result.data) {
            setError(result.status === 404 ? '' : result.error || 'Live Trades could not be loaded.');
            return;
        }
        onAvailability({ enabled: result.data.enabled, demoLogin: result.data.demo_login ?? null });
        setRows(result.data.sessions);
        setReady(true);
    }, [onAvailability]);

    useEffect(() => {
        const onFocus = () => { if (!document.hidden) void refresh(); };
        void refresh();
        window.addEventListener(riseFallChanged, onFocus);
        document.addEventListener('visibilitychange', onFocus);
        return () => {
            window.removeEventListener(riseFallChanged, onFocus);
            document.removeEventListener('visibilitychange', onFocus);
        };
    }, [refresh]);

    useEffect(() => {
        if (!rows.length || rows.every(row => row.status === 'stopped' && !row.open_contract)) return;
        const next = rows.reduce((delay, row) => {
            if (row.open_contract?.expiry_time) {
                const remaining = Date.parse(row.open_contract.expiry_time) - Date.now();
                return Math.min(delay, Math.max(5_000, remaining + 1_000));
            }
            return row.status === 'stopped' ? delay : Math.min(delay, 5_000);
        }, 120_000);
        const timer = window.setTimeout(() => { if (!document.hidden) void refresh(); }, next);
        return () => window.clearTimeout(timer);
    }, [rows, refresh]);

    async function control(row: Session, action: 'stop' | 'quote' | 'sell') {
        const position = row.open_contract;
        setError('');
        setBusy(prev => ({ ...prev, [row.id]: true }));
        try {
            const result = await premiumRequest<{ quote?: Quote }>('/rise-fall', {
                method: 'POST',
                body: { action, id: row.id, contract: position?.id,
                    ...(action === 'sell' && position ? { price: quotes[position.id]?.sell_price } : {}) },
            });
            if (!result.ok) setError(result.error || 'Deriv could not confirm the action.');
            if (position) {
                setQuotes(prev => {
                    const next = { ...prev };
                    delete next[position.id];
                    if (action === 'quote' && result.data?.quote) next[position.id] = result.data.quote;
                    return next;
                });
                if (action === 'quote' && result.ok && !result.data?.quote) {
                    setError('Deriv does not currently offer resale for this contract.');
                }
            }
            await refresh();
        } finally {
            setBusy(prev => ({ ...prev, [row.id]: false }));
        }
    }

    if (!ready && !pending && !error) return null;
    return (
        <section className='dtl__card' aria-label='Live Trades'>
            <h3>Live Trades</h3>
            <button type='button' className='dtl__reset-btn' onClick={() => { setError(''); void refresh(); }}>Refresh</button>
            {pending && (
                <button type='button' className='dtl__start-btn' disabled={busy.pending} onClick={async () => {
                    setBusy(prev => ({ ...prev, pending: true }));
                    try {
                        const saved = sessionStorage.getItem(pendingRiseFallStart);
                        if (!saved) return;
                        const result = await submitRiseFallStart(JSON.parse(saved));
                        setError(result.ok ? '' : result.error || 'The original Start is still unconfirmed.');
                    } catch {
                        setError('The original Start could not be restored.');
                    } finally {
                        setBusy(prev => ({ ...prev, pending: false }));
                    }
                }}>Verify pending Start</button>
            )}
            {error && <p role='alert'>{error}</p>}
            {ready && !rows.length && <p>No active server-side Rise/Fall sessions.</p>}
            {rows.map(row => {
                const position = row.open_contract;
                const quote = position && quotes[position.id];
                return (
                    <div key={row.id} className='dtl__stats-bar'>
                        <strong>{row.symbol} · {row.contract_type === 'CALL' ? 'Rise' : 'Fall'}</strong>
                        <span>{row.is_virtual ? 'Demo' : 'Real'} · {row.loginid}</span>
                        <span>{row.status === 'stopped' ? 'Stopped' : position ? 'Open' : 'Awaiting Deriv confirmation'}</span>
                        {row.unresolved && !position && <span>Purchase outcome unverified. Check your Deriv account.</span>}
                        {position && <span>{position.stake} {row.currency} · #{position.broker_contract_id}</span>}
                        {position?.expiry_time && <time dateTime={position.expiry_time}>{new Date(position.expiry_time).toLocaleString()}</time>}
                        {row.status !== 'stopped' && (
                            <button type='button' className='dtl__stop-btn' disabled={busy[row.id]} onClick={() => void control(row, 'stop')}>Stop</button>
                        )}
                        {position && (
                            quote?.sell_price != null
                                ? <button type='button' className='dtl__stop-btn' disabled={busy[row.id]} onClick={() => void control(row, 'sell')}>
                                    Sell for {quote.sell_price} {row.currency}
                                </button>
                                : <button type='button' className='dtl__reset-btn' disabled={busy[row.id]} onClick={() => void control(row, 'quote')}>Check resale</button>
                        )}
                    </div>
                );
            })}
        </section>
    );
}

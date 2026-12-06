import { useCallback, useEffect, useRef, useState } from 'react';
import { premiumRequest } from '@/utils/premium/api';
import CollapsibleCard from './collapsible-card';
import type { TradingLabStakeConfig } from './trading-lab-money-management';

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

type Position = { id: string; broker_contract_id: string; stake: number; expiry_time: string | null };
type Session = {
    id: string; loginid: string; symbol: string; contract_type: string; currency: string;
    status: string; trade_count: number; open_contract: Position | null; unresolved: boolean;
    purchase_state?: 'in_flight' | 'unknown' | null;
};
type Quote = { sell_price: number | null };
type Receipt = Pick<RiseFallStart, 'loginid' | 'symbol' | 'contract_type'> & {
    status: 'sending' | 'unconfirmed' | 'rejected' | 'accepted';
    id?: string;
    error?: string;
};
type Settlement = {
    loginid: string; broker_contract_id: string; profit: number; settled_at: string;
    broker_contracts: { symbol: string; contract_type: string; bot_sessions: { currency: string } };
};
type Snapshot = { sessions: Session[]; receipt?: Session | null; latest_settlement?: Settlement | null };
type LiveTradesResponse = Snapshot & { enabled: boolean };

export type RiseFallAvailability = { enabled: boolean };

function readPendingStarts(): RiseFallStart[] {
    try {
        const saved: RiseFallStart | RiseFallStart[] | null = JSON.parse(sessionStorage.getItem(pendingRiseFallStart) ?? 'null');
        return Array.isArray(saved) ? saved : saved ? [saved] : [];
    } catch {
        return [];
    }
}

function storePendingStarts(starts: RiseFallStart[]) {
    if (starts.length === 0) sessionStorage.removeItem(pendingRiseFallStart);
    else sessionStorage.setItem(pendingRiseFallStart, JSON.stringify(starts.length === 1 ? starts[0] : starts));
}

const layerName = (layer: Pick<Session, 'symbol' | 'contract_type'>) =>
    `${layer.symbol} · ${layer.contract_type === 'CALL' ? 'Rise' : 'Fall'}`;
const layerId = (id: string) => `Layer ${id.slice(-8)}`;

const awaitingSettlement = (position?: Session['open_contract']) =>
    Boolean(position?.expiry_time && Date.parse(position.expiry_time) <= Date.now());

function layerStatus(row: Session) {
    if (row.open_contract) {
        if (awaitingSettlement(row.open_contract)) return 'Expired · awaiting Deriv settlement';
        return ['stopped', 'stop_requested'].includes(row.status)
            ? 'Open · stopping after settlement'
            : 'Open · confirmed by Deriv';
    }
    if (row.purchase_state === 'in_flight') return 'Order processing · awaiting Deriv confirmation';
    if (row.unresolved) return 'Purchase outcome unverified';
    if (row.status === 'stopped') return row.trade_count > 0 ? 'Stopped · settled' : 'Stopped before purchase';
    if (row.status === 'stop_requested') return 'Stopping';
    if (row.trade_count > 0) return 'Previous contract settled · awaiting next entry';
    if (row.status === 'scheduled') return 'Scheduled · awaiting entry';
    return 'Awaiting Deriv confirmation';
}

function riseFallStartMessage(receipt: Receipt, row?: Session | null) {
    if (receipt.status === 'sending') return 'Sending Start…';
    if (receipt.status === 'unconfirmed') return [receipt.error, 'Start unconfirmed. Use Verify pending Start in Live Trades.']
        .filter(Boolean).join(' ');
    if (receipt.status === 'rejected') return receipt.error || 'Start rejected.';
    if (!row) return 'Start accepted by server · awaiting Deriv confirmation';
    return layerStatus(row);
}

function riseFallResalePL(price: number, stake: number, currency: string) {
    return new Intl.NumberFormat(undefined, {
        style: 'currency', currency, currencyDisplay: 'code', signDisplay: 'always',
    }).format(price === stake ? 0 : price - stake);
}

export function useRiseFallLiveTrades(enabled: boolean, loginid?: string) {
    const [availability, setAvailability] = useState<RiseFallAvailability>({ enabled: false });
    const [snapshot, setSnapshot] = useState<Snapshot>({ sessions: [] });
    const [ready, setReady] = useState(false);
    const [loadError, setLoadError] = useState('');
    const [pendingStarts, setPendingStarts] = useState(() => enabled ? readPendingStarts() : []);
    const [receipt, setReceipt] = useState<Receipt | null>(() => {
        const pending = pendingStarts[pendingStarts.length - 1];
        return pending ? { loginid: pending.loginid, symbol: pending.symbol, contract_type: pending.contract_type,
            status: 'unconfirmed' } : null;
    });
    const receiptId = useRef<string | undefined>(undefined);
    const revision = useRef(0);
    const submitting = useRef(new Set<string>());
    const latestStartId = useRef(pendingStarts[pendingStarts.length - 1]?.request_id);

    const refresh = useCallback(async (reconcile = false) => {
        if (!enabled) return;
        const serial = ++revision.current;
        const result = await premiumRequest<LiveTradesResponse>('/rise-fall', {
            query: {
                ...(receiptId.current ? { session_id: receiptId.current } : {}),
                ...(loginid ? { loginid } : {}),
                ...(reconcile ? { reconcile: '1' } : {}),
            },
        });
        if (serial !== revision.current) return;
        if (!result.ok || !result.data) {
            setLoadError(result.status === 404 ? '' : result.error || 'Live Trades could not be loaded.');
            return;
        }
        setLoadError('');
        setAvailability({ enabled: result.data.enabled });
        setSnapshot(result.data);
        setReady(true);
    }, [enabled, loginid]);

    const submit = useCallback(async (input: RiseFallStart) => {
        const requestId = input.request_id;
        if (submitting.current.has(requestId)) return;
        submitting.current.add(requestId);
        const saved = readPendingStarts();
        const verifying = saved.some(start => start.request_id === requestId);
        latestStartId.current = requestId;
        const layer = { loginid: input.loginid, symbol: input.symbol, contract_type: input.contract_type };
        receiptId.current = undefined;
        setReceipt({ ...layer, status: 'sending' });
        setPendingStarts(saved.filter(start => !submitting.current.has(start.request_id)));
        const finish = (status: Receipt['status'], id?: string, error?: string) => {
            if (latestStartId.current !== requestId) return;
            receiptId.current = id;
            setReceipt({ ...layer, status, id, error });
        };
        try {
            if (!verifying) storePendingStarts([...saved, input]);
            const result = await premiumRequest<{ id: string; server_owned: boolean }>('/rise-fall', {
                method: 'POST', body: input,
            });
            if (result.data?.server_owned && result.data.id) {
                storePendingStarts(readPendingStarts().filter(start => start.request_id !== requestId));
                finish('accepted', result.data.id);
            } else if (!verifying && [400, 401, 403, 409, 413].includes(result.status)) {
                storePendingStarts(readPendingStarts().filter(start => start.request_id !== requestId));
                finish('rejected', undefined, result.error);
            } else {
                finish('unconfirmed', undefined, result.error);
            }
        } catch {
            finish('unconfirmed');
        } finally {
            submitting.current.delete(requestId);
            setPendingStarts(readPendingStarts().filter(start => !submitting.current.has(start.request_id)));
            void refresh();
        }
    }, [refresh]);

    useEffect(() => {
        if (!enabled) return;
        const onFocus = () => { if (!document.hidden) void refresh(); };
        void refresh();
        document.addEventListener('visibilitychange', onFocus);
        return () => {
            ++revision.current;
            document.removeEventListener('visibilitychange', onFocus);
        };
    }, [enabled, refresh]);

    const rows = snapshot.sessions;
    const receiptRow = receipt?.id
        ? rows.find(row => row.id === receipt.id) ?? (snapshot.receipt?.id === receipt.id ? snapshot.receipt : null)
        : null;
    useEffect(() => {
        const waitingForRow = receipt?.status === 'accepted' && !receiptRow;
        if (!waitingForRow && !rows.some(row => row.status !== 'stopped' || row.open_contract || row.unresolved)) return;
        const next = rows.reduce((delay, row) => {
            if (row.open_contract?.expiry_time) {
                const remaining = Date.parse(row.open_contract.expiry_time) - Date.now();
                return Math.min(delay, Math.max(2_000, remaining + 500));
            }
            return row.status === 'stopped' && !row.unresolved ? delay : Math.min(delay, 5_000);
        }, waitingForRow ? 5_000 : 120_000);
        let timer: number;
        let cancelled = false;
        const poll = async () => {
            if (!document.hidden) await refresh();
            if (!cancelled) timer = window.setTimeout(poll, next);
        };
        timer = window.setTimeout(poll, next);
        return () => {
            cancelled = true;
            window.clearTimeout(timer);
        };
    }, [receipt?.status, receiptRow, rows, refresh]);

    const latestSettlement = snapshot.latest_settlement?.loginid === loginid ? snapshot.latest_settlement : null;
    return { availability, latestSettlement, loadError, pendingStarts, ready, receipt, receiptRow, refresh, rows, submit };
}

function LayerDetails({ row }: { row: Session }) {
    const position = row.open_contract;
    return (
        <div className='dtl__rise-fall-layer-details'>
            <strong>{layerName(row)}</strong>
            <span>{layerId(row.id)} · {layerStatus(row)}</span>
            {position && <span>Stake {position.stake} {row.currency} · Contract #{position.broker_contract_id}</span>}
            {position?.expiry_time && (
                <span>Expires <time dateTime={position.expiry_time}>{new Date(position.expiry_time).toLocaleString()}</time></span>
            )}
            {row.trade_count > 0 && <span>Settled trades in this layer: {row.trade_count}</span>}
        </div>
    );
}

type LayerView = {
    rows: Session[];
    receipt: Receipt | null;
    receiptRow: Session | null;
};

function StartReceipt({ receipt, receiptRow }: Pick<LayerView, 'receipt' | 'receiptRow'>) {
    if (!receipt) return null;
    return (
        <p>
            {layerName(receipt)}{receipt.id && ` · ${layerId(receipt.id)}`} · {riseFallStartMessage(receipt, receiptRow)}
            {receiptRow?.open_contract && ` · Contract #${receiptRow.open_contract.broker_contract_id}`}
        </p>
    );
}

export function RiseFallStartFeedback({ rows, receipt, receiptRow, loadError, onOpenWatch }: LayerView & {
    loadError: string;
    onOpenWatch: () => void;
}) {
    const open = rows.filter(row => row.open_contract && !awaitingSettlement(row.open_contract)).length;
    return (
        <div className='dtl__rise-fall-feedback'>
            <div role='status' aria-atomic='true'>
                <p>Active layers: {rows.length} · Deriv-confirmed open trades: {open}{loadError && ' · Last known counts'}</p>
                <StartReceipt receipt={receipt} receiptRow={receiptRow} />
            </div>
            {(rows.length > 0 || receipt) && <button type='button' className='dtl__reset-btn' onClick={onOpenWatch}>View active layers</button>}
        </div>
    );
}

export function RiseFallLiveTrades({ rows, ready, receipt, loadError, refresh, submit, pendingStarts, latestSettlement, wrapCard }: LayerView & Pick<
    ReturnType<typeof useRiseFallLiveTrades>, 'ready' | 'loadError' | 'refresh' | 'submit' | 'pendingStarts'
> & {
    latestSettlement?: Settlement | null;
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
}) {
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<Record<string, boolean>>({});
    const [quotes, setQuotes] = useState<Record<string, Quote>>({});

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
                if (action === 'quote' && result.ok && result.data?.quote?.sell_price == null) {
                    setError('Deriv does not currently offer resale for this contract.');
                }
            }
            await refresh();
        } finally {
            setBusy(prev => ({ ...prev, [row.id]: false }));
        }
    }

    if (!ready && !receipt && !loadError) return null;
    const card = (
        <CollapsibleCard title='Live Trades' ariaLabel='Live Trades' subtitle='Manage active layers and Deriv resale offers'
            persistenceKey='digit_trading_lab_rise_fall_live_trades'>
            <button type='button' className='dtl__reset-btn' onClick={() => { setError(''); void refresh(true); }}>Refresh</button>
            {pendingStarts.map(start => (
                <button key={start.request_id} type='button' className='dtl__start-btn' onClick={() => void submit(start)}>
                    {pendingStarts.length === 1 ? 'Verify pending Start' : `Verify ${layerName(start)} Start`}
                </button>
            ))}
            {(error || loadError) && <p role='alert'>{error || loadError}</p>}
            {ready && !rows.length && <p>No active server-side Rise/Fall sessions.</p>}
            {latestSettlement && (
                <div className='dtl__rise-fall-layer-details'>
                    <strong>Latest settlement · {layerName(latestSettlement.broker_contracts)}</strong>
                    <span>{riseFallResalePL(latestSettlement.profit, 0, latestSettlement.broker_contracts.bot_sessions.currency)}
                        {' · '}Contract #{latestSettlement.broker_contract_id}</span>
                    <time dateTime={latestSettlement.settled_at}>{new Date(latestSettlement.settled_at).toLocaleString()}</time>
                </div>
            )}
            {rows.map(row => {
                const position = row.open_contract;
                const canResell = position && !awaitingSettlement(position);
                const price = position ? quotes[position.id]?.sell_price : null;
                return (
                    <div key={row.id} className='dtl__rise-fall-layer'>
                        <LayerDetails row={row} />
                        {row.unresolved && row.purchase_state !== 'in_flight' && !position && (
                            <p>Check your Deriv transactions before starting this layer again.</p>
                        )}
                        <div className='dtl__rise-fall-layer-actions'>
                            {!['stopped', 'stop_requested'].includes(row.status) && (
                                <button type='button' className='dtl__stop-btn' disabled={busy[row.id]} onClick={() => void control(row, 'stop')}>Stop</button>
                            )}
                            {canResell && (
                                <button type='button' className='dtl__reset-btn' disabled={busy[row.id]}
                                    onClick={() => void control(row, 'quote')}>{price == null ? 'Check resale' : 'Refresh resale offer'}</button>
                            )}
                        </div>
                        {canResell && price != null && (
                            <div className='dtl__rise-fall-layer-details'>
                                <span>Deriv resale offer: {price} {row.currency}</span>
                                <strong>Profit/loss at this offer: {riseFallResalePL(price, position.stake, row.currency)}</strong>
                                <button type='button' className='dtl__stop-btn' disabled={busy[row.id]}
                                    onClick={() => void control(row, 'sell')}>
                                    {price === 0 ? 'Sell at market' : `Sell for ${price} ${row.currency}`}
                                </button>
                            </div>
                        )}
                    </div>
                );
            })}
        </CollapsibleCard>
    );
    return wrapCard ? <>{wrapCard(card, 'premium_live_trades')}</> : card;
}

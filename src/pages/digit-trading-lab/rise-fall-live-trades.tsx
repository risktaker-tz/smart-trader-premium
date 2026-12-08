import { useCallback, useEffect, useRef, useState } from 'react';
import { premiumRequest } from '@/utils/premium/api';
import { SettlementActivity } from '@/components/premium/settlement-activity';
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
    gold_rise_fall?: boolean;
    settings: TradingLabStakeConfig;
};

type Position = { id: string; broker_contract_id: string; stake: number; expiry_time: string | null };
type Session = {
    id: string; loginid: string; symbol: string; contract_type: string; currency: string;
    status: string; trade_count: number; open_contract: Position | null; unresolved: boolean;
    duration_seconds?: number; force_sync?: boolean; gold_rise_fall?: boolean; last_error?: string | null; stop_reason?: string | null;
    last_settlement?: { broker_contract_id: string; profit: number; settled_at: string } | null;
    cumulative_pl?: number;
    scheduled_entry?: string | null;
    purchase_state?: 'in_flight' | 'unknown' | null;
};
type Quote = { sell_price: number | null };
type Receipt = Pick<RiseFallStart, 'loginid' | 'symbol' | 'contract_type' | 'gold_rise_fall'> & {
    status: 'sending' | 'unconfirmed' | 'rejected' | 'accepted';
    id?: string;
    error?: string;
};
type Snapshot = { sessions: Session[]; receipt?: Session | null };
type LiveTradesResponse = Snapshot & { enabled: boolean; scheduled_min_autonomous_seconds?: number | null };

export type RiseFallAvailability = { enabled: boolean; scheduledMinimum?: number };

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

const awaitingSettlement = (position?: Session['open_contract'], now = Date.now()) =>
    Boolean(position?.expiry_time && Date.parse(position.expiry_time) <= now);

const entryMessages: Record<string, string> = {
    gold_market_closed: 'Deriv Gold market closed or suspended · no order sent',
    gold_duration_not_eligible: 'Gold duration no longer eligible · no order sent',
    rise_fall_link: 'Checking the linked Deriv account',
    rise_fall_relink: 'Deriv authorization failed · reconnect this account',
    rise_fall_connection: 'Deriv connection unavailable · retrying before purchase',
    rise_fall_quote: 'Deriv quote unavailable · retrying before purchase',
    rise_fall_quote_rejected: 'Deriv rejected the requested quote',
    rise_fall_exact_sync_waiting: 'Force Sync · waiting for the next candle boundary',
    rise_fall_sync_rejected: 'Deriv rejected the Force Sync quote · no new order sent',
    rise_fall_scheduled_entry_missing: 'Scheduled entry could not be verified · no order sent',
    rise_fall_scheduled_entry_expired: 'Scheduled entry window missed · no order sent',
    rise_fall_start_expired: 'Too little time left before the Force Sync boundary · no new order sent',
};
const timeframe = (s: number) => s % 86400 === 0 ? `${s / 86400}d`
    : s % 3600 === 0 ? `${s / 3600}h` : s % 60 === 0 ? `${s / 60}m` : `${s}s`;
const countdown = (expiry: number, now: number) => {
    const seconds = Math.max(0, Math.ceil((expiry - now) / 1000));
    const hh = Math.floor(seconds / 3600);
    const mm = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
};

function layerStatus(row: Session, now = Date.now()) {
    if (row.open_contract) {
        if (awaitingSettlement(row.open_contract, now)) return 'Expired · awaiting Deriv settlement';
        return ['stopped', 'stop_requested'].includes(row.status)
            ? 'Open · stopping after settlement'
            : 'Open · confirmed by Deriv';
    }
    if (row.purchase_state === 'in_flight') return 'Order processing · awaiting Deriv confirmation';
    if (row.unresolved) return 'Purchase outcome unverified';
    if (row.status === 'stopped') return entryMessages[row.stop_reason || ''] || (row.trade_count > 0 ? 'Stopped · settled' : 'Stopped before purchase');
    if (row.status === 'stop_requested') return 'Stopping';
    if (row.last_error && entryMessages[row.last_error]) return entryMessages[row.last_error];
    if (row.trade_count > 0) return 'Previous contract settled · awaiting next entry';
    if (row.status === 'scheduled' || (row.scheduled_entry && Date.parse(row.scheduled_entry) > now)) {
        return 'Scheduled · awaiting entry';
    }
    return 'Preparing order · not sent to Deriv';
}

function riseFallStartMessage(receipt: Receipt, row?: Session | null) {
    if (receipt.status === 'sending') return 'Sending Start…';
    if (receipt.status === 'unconfirmed') return [receipt.error, 'Start unconfirmed. Use Verify pending Start in Live Trades.']
        .filter(Boolean).join(' ');
    if (receipt.status === 'rejected') return receipt.error || 'Start rejected.';
    if (!row) return 'Start accepted · preparing order';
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
        return pending ? { loginid: pending.loginid, symbol: pending.symbol, contract_type: pending.contract_type, gold_rise_fall: pending.gold_rise_fall,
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
        const minimum = result.data.scheduled_min_autonomous_seconds;
        setAvailability({ enabled: result.data.enabled,
            scheduledMinimum: typeof minimum === 'number' && Number.isSafeInteger(minimum) && minimum > 0 ? minimum : undefined });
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
        const layer = { loginid: input.loginid, symbol: input.symbol, contract_type: input.contract_type, gold_rise_fall: input.gold_rise_fall };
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
        ? (snapshot.receipt?.id === receipt.id ? snapshot.receipt : null) ?? rows.find(row => row.id === receipt.id) ?? null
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

    return { accountLoginId: loginid, availability, loadError, pendingStarts, ready, receipt, receiptRow, refresh, rows, submit };
}

function LayerDetails({ row, now }: { row: Session; now: number }) {
    const position = row.open_contract;
    const expiry = Date.parse(position?.expiry_time ?? '');
    return (
        <div className='dtl__rise-fall-layer-details'>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.6rem' }}>
                <strong>{layerName(row)}</strong>
                {Number.isFinite(expiry) && (
                    <span style={{ fontVariantNumeric: 'tabular-nums' }} role='timer' aria-label='Time until Deriv contract expiry'>
                        {expiry > now ? `${countdown(expiry, now)} remaining` : 'Awaiting settlement'}
                    </span>
                )}
            </div>
            <span>{layerId(row.id)} · {layerStatus(row, now)}</span>
            {Boolean(row.duration_seconds) && (
                <span>{timeframe(row.duration_seconds!)} timeframe · Force Sync {row.force_sync ? 'on' : 'off'}</span>
            )}
            {!position && row.trade_count === 0 && row.scheduled_entry && !row.force_sync && (
                <span>Scheduled entry <time dateTime={row.scheduled_entry}>{new Date(row.scheduled_entry).toLocaleString()}</time></span>
            )}
            {position && <span>Stake {position.stake} {row.currency} · Contract #{position.broker_contract_id}</span>}
            {position?.expiry_time && (
                <span>Expires <time dateTime={position.expiry_time}>{new Date(position.expiry_time).toLocaleString()}</time></span>
            )}
            {row.trade_count > 0 && <span>Settled trades in this layer: {row.trade_count}{row.cumulative_pl != null ? ` · ${riseFallResalePL(row.cumulative_pl, 0, row.currency)} total` : ''}</span>}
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
            {receiptRow?.last_settlement && ` · This layer’s latest result: ${riseFallResalePL(receiptRow.last_settlement.profit, 0, receiptRow.currency)}`}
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

export function RiseFallLiveTrades({ rows, ready, receipt, loadError, refresh, submit, pendingStarts, wrapCard, accountLoginId,
    persistenceKey = 'digit_trading_lab_rise_fall_live_trades' }: LayerView & Pick<
    ReturnType<typeof useRiseFallLiveTrades>, 'ready' | 'loadError' | 'refresh' | 'submit' | 'pendingStarts'
> & {
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
    persistenceKey?: string;
    accountLoginId?: string;
}) {
    const [error, setError] = useState('');
    const [settlementRefresh, setSettlementRefresh] = useState(0);
    const [now, setNow] = useState(Date.now);
    const lastExpiry = rows.reduce((end, row) => Math.max(end, Date.parse(row.open_contract?.expiry_time ?? '') || 0), 0);
    useEffect(() => {
        setNow(Date.now());
        if (lastExpiry <= Date.now()) return;
        const updateClock = () => {
            const time = Date.now();
            setNow(time);
            if (time >= lastExpiry) window.clearInterval(timer);
        };
        const timer = window.setInterval(updateClock, 1000);
        document.addEventListener('visibilitychange', updateClock);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', updateClock);
        };
    }, [lastExpiry]);
    const [busy, setBusy] = useState<Record<string, boolean>>({});
    const [quotes, setQuotes] = useState<Record<string, { price: number | null; unavailable?: boolean }>>({});
    const quoteTargets = JSON.stringify(rows.flatMap(row => {
        const position = row.open_contract;
        return position && !awaitingSettlement(position, now)
            ? [{ session: row.id, contract: position.id, expiry: position.expiry_time }] : [];
    }));
    useEffect(() => {
        const targets: { session: string; contract: string; expiry: string | null }[] = JSON.parse(quoteTargets);
        const active = new Set(targets.map(target => target.contract));
        setQuotes(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => active.has(id))));
        if (!targets.length) return;
        let cancelled = false;
        const timers = new Set<number>();
        const inFlight = new Set<string>();
        const schedule = (callback: () => void, delay: number) => {
            const timer = window.setTimeout(() => { timers.delete(timer); callback(); }, delay);
            timers.add(timer);
        };
        async function load(target: typeof targets[number]) {
            if (cancelled || document.hidden || inFlight.has(target.contract) ||
                (target.expiry && Date.parse(target.expiry) <= Date.now())) return;
            inFlight.add(target.contract);
            try {
                const result = await premiumRequest<{ quote?: Quote | null }>('/rise-fall', {
                    method: 'POST', body: { action: 'quote', id: target.session, contract: target.contract },
                });
                const quote = result.ok ? { price: result.data?.quote?.sell_price ?? null } : { price: null, unavailable: true };
                if (!cancelled) setQuotes(previous => ({ ...previous, [target.contract]: quote }));
            } catch {
                if (!cancelled) setQuotes(previous => ({ ...previous, [target.contract]: { price: null, unavailable: true } }));
            } finally {
                inFlight.delete(target.contract);
                if (!cancelled && !document.hidden) schedule(() => void load(target), 45_000);
            }
        }
        const refreshQuotes = () => {
            timers.forEach(timer => window.clearTimeout(timer));
            timers.clear();
            if (!document.hidden) targets.forEach((target, index) => {
                if (index === 0) void load(target);
                else schedule(() => void load(target), index * 1_500);
            });
        };
        refreshQuotes();
        document.addEventListener('visibilitychange', refreshQuotes);
        return () => {
            cancelled = true;
            timers.forEach(timer => window.clearTimeout(timer));
            document.removeEventListener('visibilitychange', refreshQuotes);
        };
    }, [quoteTargets]);

    async function control(row: Session, action: 'stop' | 'sell') {
        const position = row.open_contract;
        setError('');
        setBusy(prev => ({ ...prev, [row.id]: true }));
        try {
            const result = await premiumRequest<{ quote?: Quote }>('/rise-fall', {
                method: 'POST',
                body: { action, id: row.id, contract: position?.id,
                    ...(action === 'sell' && position ? { price: quotes[position.id]?.price } : {}) },
            });
            if (!result.ok) setError(result.error || 'Deriv could not confirm the action.');
            if (position && action === 'sell') {
                setQuotes(prev => ({ ...prev, [position.id]: { price: null, unavailable: !result.ok } }));
            }
            await refresh();
        } finally {
            setBusy(prev => ({ ...prev, [row.id]: false }));
        }
    }

    if (!ready && !receipt && !loadError) return null;
    const card = (
        <CollapsibleCard title='Live Trades' ariaLabel='Live Trades' subtitle='Manage active layers and Deriv resale offers'
            persistenceKey={persistenceKey}>
            <button type='button' className='dtl__reset-btn' onClick={() => { setError(''); setSettlementRefresh(v => v + 1); void refresh(true); }}>Refresh</button>
            {pendingStarts.map(start => (
                <button key={start.request_id} type='button' className='dtl__start-btn' onClick={() => void submit(start)}>
                    {pendingStarts.length === 1 ? 'Verify pending Start' : `Verify ${layerName(start)} Start`}
                </button>
            ))}
            {(error || loadError) && <p role='alert'>{error || loadError}</p>}
            {ready && !rows.length && <p>No active server-side Rise/Fall sessions.</p>}
            {rows.map(row => {
                const position = row.open_contract;
                const canResell = position && !awaitingSettlement(position, now);
                const offer = position ? quotes[position.id] : undefined;
                const price = offer?.price;
                return (
                    <div key={row.id} className='dtl__rise-fall-layer'>
                        <LayerDetails row={row} now={now} />
                        {row.unresolved && row.purchase_state !== 'in_flight' && !position && (
                            <p>Check your Deriv transactions before starting this layer again.</p>
                        )}
                        <div className='dtl__rise-fall-layer-actions'>
                            {!['stopped', 'stop_requested'].includes(row.status) && (
                                <button type='button' className='dtl__stop-btn' disabled={busy[row.id]} onClick={() => void control(row, 'stop')}>Stop</button>
                            )}

                        </div>
                        {canResell && price == null && (
                            <span>{!offer ? 'Loading resale offer…'
                                : offer.unavailable ? 'Resale offer temporarily unavailable' : 'No resale offer'}</span>
                        )}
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
            <SettlementActivity lab='trading' loginid={accountLoginId} gold={persistenceKey === 'digit_trading_lab_gold_live_trades'} refreshVersion={settlementRefresh} />
        </CollapsibleCard>
    );
    return wrapCard ? <>{wrapCard(card, 'premium_live_trades')}</> : card;
}


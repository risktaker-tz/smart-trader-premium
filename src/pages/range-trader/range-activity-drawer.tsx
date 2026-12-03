import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import RunPanel from '@/components/run-panel';
import { JournalItem } from '@/components/journal/journal-components';
import { MessageTypes } from '@/external/bot-skeleton';
import TransactionRow from '@/components/transactions/transaction';
import type { TContractInfo } from '@/components/summary/summary-card.types';
import { useStore } from '@/hooks/useStore';
import { localize } from '@deriv-com/translations';
import { observer } from 'mobx-react-lite';
import { premiumRequest } from '@/utils/premium/api';
import { groupJournalEntries, type JournalEntryLike } from './journal-group';
import Dialog from '@/components/shared_ui/dialog';
import { isOpenRangeTrade as isOpen, rangeDrawerDisplay } from './activity-display';

type Session = {
    id: string;
    name: string;
    status: string;
    currency: string;
    trade_count: number;
    win_count: number;
    loss_count: number;
    cumulative_pl: number;
    last_error: string | null;
};

type Transaction = {
    id: string;
    broker_contract_id: string;
    symbol: string;
    contract_type: string;
    stake: number;
    profit: number | null;
    status: string;
    currency: string;
    purchase_time_utc: string | null;
    expiry_time_utc: string | null;
    layer_id: string | null;
    range_layers?: { status: string; suppress_auto_replace: boolean } | null;
    /** Server-authoritative: the owning layer has stopped THIS contract's chain. */
    chain_stopped?: boolean;
};

type Props = {
    session: Session | null;
    displayBaseline: string | null;
    journal: JournalEntryLike[];
    busy: boolean;
    notice: { tone: 'info' | 'error'; text: string } | null;
    onReconnect?: () => void;
    /** Stop THIS contract's activity chain only — the layer keeps trading. */
    onStopContract?: (contractRowId: string) => void;
    /** Immediate sale of THIS contract (one request, one outcome). */
    onSellContract?: (contractRowId: string) => void;
    /** Scoped display Reset for this account's Range views (§6). */
    onReset?: () => void;
};


const RangeActivityDrawer = observer(({ session, displayBaseline, journal, busy, notice, onReconnect, onStopContract, onSellContract, onReset }: Props) => {
    const { run_panel } = useStore();
    const [host, setHost] = useState<HTMLElement | null>(null);
    const [activity, setActivity] = useState<{ id: string; trades: Transaction[]; baseline?: string | null; error?: string } | null>(null);
    const [isResetDialogOpen, setResetDialogOpen] = useState(false);
    const sessionId = session?.id;

    useEffect(() => setHost(document.getElementById('range-run-panel-host')), []);
    useEffect(() => {
        if (!sessionId || !run_panel.is_drawer_open) return;
        let current = true;
        const refresh = async () => {
            const response = await premiumRequest<{ transactions: Transaction[]; display_baseline?: string | null }>('/range', {
                query: { op: 'transactions', session_id: sessionId },
            });
            if (!current) return;
            if (response.ok && response.data) setActivity({ id: sessionId, trades: response.data.transactions, baseline: response.data.display_baseline });
            else setActivity({ id: sessionId, trades: [], error: response.error || localize('Could not load transactions.') });
        };
        void refresh();
        const timer = window.setInterval(() => void refresh(), 10000);
        return () => { current = false; window.clearInterval(timer); };
    }, [displayBaseline, sessionId, run_panel.is_drawer_open]);

    if (!host) return null;
    const current = activity?.id === sessionId ? activity : null;
    const empty = localize('Start a Range Trader session to see activity.');
    const serverBaseline = current?.baseline ?? '';
    const baseline = displayBaseline && displayBaseline > serverBaseline ? displayBaseline : serverBaseline || null;
    const { visible: trades, statistics } = rangeDrawerDisplay(current?.trades ?? [], baseline);
    const visibleJournal = baseline ? journal.filter(entry => Date.parse(entry.at_utc) >= Date.parse(baseline)) : journal;
    const latestTrades = [...trades.filter(isOpen), ...trades.filter(trade => !isOpen(trade))];
    return createPortal(
        <>
        <RunPanel activity={{
            onReset: onReset ? () => setResetDialogOpen(true) : undefined,
            isResetDisabled: visibleJournal.length === 0 && trades.length === 0,
            statistics: session && current && !current.error ? {
                currency: session.currency,
                ...statistics,
                ...(!baseline && {
                    total_profit: Number(session.cumulative_pl),
                    number_of_runs: session.trade_count,
                    won_contracts: session.win_count,
                    lost_contracts: session.loss_count,
                }),
            } : undefined,
            summary: <div className='run-panel-tab__content range-run-summary'>
                {(notice || busy) && <p role='status'>{notice?.text ?? localize('Checking Range Trader…')}</p>}
                    {onReconnect && <button type='button' className='range-btn range-btn--primary' disabled={busy} onClick={onReconnect}>
                        {localize('Reconnect to Deriv')}
                    </button>}
                {session ? <>
                    <h3>{session.name}</h3>
                    <p>{session.status.replace(/_/g, ' ')}</p>
                    {session.last_error && <p role='status'>{session.last_error}</p>}
                    {current?.error && <p role='status'>{current.error}</p>}
                    {!current && <p role='status'>{localize('Loading trades…')}</p>}
                    {latestTrades.map(trade => {
                        const profit = trade.profit === null ? null : Number(trade.profit);
                        const money = (amount: number) => `${amount.toLocaleString(undefined, {
                            minimumFractionDigits: 2, maximumFractionDigits: 2,
                        })} ${trade.currency}`;
                        const openedAt = trade.purchase_time_utc && new Date(trade.purchase_time_utc).toLocaleTimeString();
                        const expiresAt = trade.expiry_time_utc && new Date(trade.expiry_time_utc).toLocaleTimeString();
                        const chainStopped = Boolean(trade.chain_stopped);
                        return <article key={trade.id} className='db-summary-card db-summary-card--additional range-summary-trade'>
                            <div className='dc-contract-card'>
                                <div className='range-summary-trade__details'>
                                    <strong>{trade.symbol} · {trade.contract_type}</strong>
                                    {chainStopped && isOpen(trade) ? <>
                                        <span>{localize('Stopped')} · {localize('Contract open')}</span>
                                        <span role='status'>{localize('This contract is stopped. It stays open and reconciles; when it settles it clears from positions while the layer keeps trading.')}</span>
                                    </> : <span>{trade.status.replace(/_/g, ' ')}</span>}
                                    <span>{localize('Stake')} {money(Number(trade.stake))}</span>
                                    {profit !== null && <strong className={profit < 0 ? 'pl-negative' : profit > 0 ? 'pl-positive' : undefined}>
                                        {localize('P/L')} {profit > 0 ? '+' : ''}{money(profit)}
                                    </strong>}
                                    {openedAt && <span>{localize('Purchased')} {openedAt}</span>}
                                    {expiresAt && <span>{localize('Expiry')} {expiresAt}</span>}
                                </div>
                                {/* Per-contract actions: Sell sells THIS contract immediately;
                                    Stop affects THIS contract's chain only — sibling contracts,
                                    the layer's schedule and other layers are untouched. */}
                                {trade.status === 'open' && onSellContract &&
                                    <button type='button' className='range-btn range-btn--ghost' disabled={busy}
                                        onClick={() => onSellContract(trade.id)}>
                                        {localize('Sell')}
                                    </button>}
                                {isOpen(trade) && onStopContract && !chainStopped &&
                                    <button type='button' className='range-btn range-btn--ghost' disabled={busy}
                                        onClick={() => onStopContract(trade.id)}>
                                        {localize('Stop')}
                                    </button>}
                            </div>
                        </article>;
                    })}
                </> : <p>{empty}</p>}
            </div>,
            transactions: <div className='transactions run-panel-tab__content range-run-transactions'>
                <div className='transactions__header'>
                    <span className='transactions__header-column transactions__header-type'>{localize('Type')}</span>
                    <span className='transactions__header-column transactions__header-spot'>{localize('Entry/Exit spot')}</span>
                    <span className='transactions__header-column transactions__header-profit'>{localize('Buy price and P/L')}</span>
                </div>
                <div className='transactions__scrollbar'>
                    {!sessionId && <p>{empty}</p>}
                    {sessionId && !current && <p role='status'>{localize('Loading transactions…')}</p>}
                    {current?.error && <p role='status'>{current.error}</p>}
                    {current && !current.error && trades.length === 0 && <p>{localize('No transactions for this session yet.')}</p>}
                    {trades.map(trade => {
                        const chainStopped = Boolean(trade.chain_stopped);
                        return <div key={trade.id} className='range-run-transactions__row'>
                            {trade.layer_id && <p className='range-run-transactions__layer'>
                                {localize('Layer')} {trade.layer_id.slice(0, 8)}
                                {chainStopped && isOpen(trade) ? ` · ${localize('Stopped')}` : ''}
                                {isOpen(trade) && onStopContract && !chainStopped &&
                                    <button type='button' className='range-btn range-btn--ghost' disabled={busy}
                                        onClick={() => onStopContract(trade.id)}>
                                        {localize('Stop')}
                                    </button>}
                                {trade.status === 'open' && onSellContract &&
                                    <button type='button' className='range-btn range-btn--ghost' disabled={busy}
                                        onClick={() => onSellContract(trade.id)}>
                                        {localize('Sell')}
                                    </button>}
                            </p>}
                            <TransactionRow show_unavailable_spots contract={{
                                underlying: trade.symbol,
                                contract_type: trade.contract_type,
                                buy_price: Number(trade.stake),
                                profit: trade.profit === null ? undefined : Number(trade.profit),
                                currency: trade.currency,
                                is_completed: ['won', 'lost', 'sold', 'cancelled'].includes(trade.status),
                            } as TContractInfo} />
                        </div>;
                    })}
                </div>
            </div>,
            journal: <div className='journal run-panel-tab__content--no-stat range-run-journal'>
                <div className='journal__item-list'>
                    {visibleJournal.length === 0 && <p>{localize('No journal entries for this session yet.')}</p>}
                    {groupJournalEntries(visibleJournal).map(group => {
                        const first = group.entries[0];
                        const date = new Date(group.last_at_utc);
                        const timeRange = group.count > 1
                            ? `${new Date(group.first_at_utc).toLocaleTimeString()} – ${date.toLocaleTimeString()}`
                            : date.toLocaleTimeString();
                        const reason = group.reason;
                        const retryAt = typeof first.detail?.retry_at === 'string' ? new Date(first.detail.retry_at).toLocaleTimeString() : null;
                        const message = [group.kind.replace(/_/g, ' '), group.symbol, reason,
                            retryAt && `Next check ${retryAt}`, first.profit !== null && session && `${first.profit} ${session.currency}`,
                            group.count > 1 && localize('{{count}}× between {{range}}', { count: group.count, range: timeRange })]
                            .filter(Boolean).join(' · ');
                        return <JournalItem key={`${group.kind}:${group.last_at_utc}:${group.count}`} is_new_row={false} measure={() => {}} row={{
                            unique_id: `${group.kind}:${group.last_at_utc}`, date: date.toLocaleDateString(), time: timeRange,
                            message, message_type: group.kind === 'error' ? MessageTypes.ERROR : MessageTypes.NOTIFY,
                            className: '', extra: { currency: session?.currency ?? '', profit: first.profit ?? 0 },
                        }} />;
                    })}
                </div>
            </div>,
        }} />
            <Dialog
                className='dc-dialog__wrapper--fixed'
                confirm_button_text={localize('Yes, reset')}
                has_close_icon
                is_mobile_full_width={false}
                is_visible={isResetDialogOpen}
                onCancel={() => setResetDialogOpen(false)}
                onClose={() => setResetDialogOpen(false)}
                onConfirm={() => { setResetDialogOpen(false); onReset?.(); }}
                portal_element_id='modal_root'
                title={localize('Are you sure?')}
                login={() => undefined}
            >
                {localize('This will clear the Range summary, transactions, and journal display for this account. Open positions stay manageable; broker records and risk counters are untouched.')}
            </Dialog>
        </>, host
    );
});

export default RangeActivityDrawer;

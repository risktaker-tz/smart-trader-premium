import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { localize } from '@deriv-com/translations';
import { premiumRequest } from '@/utils/premium/api';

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
};

type JournalEntry = { id: string; kind: string; at_utc: string; symbol: string | null; profit: number | null };
type Props = {
    session: Session | null;
    journal: JournalEntry[];
    busy: boolean;
    notice: { tone: 'info' | 'error'; text: string } | null;
    onClose: () => void;
    onReconnect?: () => void;
};

const sections = [
    { id: 'summary', label: 'Summary' },
    { id: 'transactions', label: 'Transactions' },
    { id: 'journal', label: 'Journal' },
] as const;

const formatMoney = (value: number, currency: string) =>
    `${Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

const formatTime = (value: string) => new Date(value).toLocaleString();

const RangeActivityDrawer = ({ session, journal, busy, notice, onClose, onReconnect }: Props) => {
    const dialog = useRef<HTMLDialogElement>(null);
    const titleId = useId();
    const [section, setSection] = useState<(typeof sections)[number]['id']>('summary');
    const [transactions, setTransactions] = useState<Transaction[] | null>(null);
    const [error, setError] = useState('');
    const sessionId = session?.id;

    useEffect(() => {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
    }, []);

    useEffect(() => {
        if (!sessionId || section !== 'transactions') return;
        let current = true;
        const refresh = async () => {
            const response = await premiumRequest<{ transactions: Transaction[] }>('/range', {
                query: { op: 'transactions', session_id: sessionId },
            });
            if (!current) return;
            if (response.ok && response.data) {
                setTransactions(response.data.transactions);
                setError('');
            } else {
                setError(response.error || localize('Could not load Range Trader transactions.'));
            }
        };
        void refresh();
        const interval = window.setInterval(() => void refresh(), 10000);
        return () => {
            current = false;
            window.clearInterval(interval);
        };
    }, [section, sessionId]);

    return (
        <dialog ref={dialog} className='range-activity' aria-labelledby={titleId} onClose={onClose}>
            <header className='range-activity__header'>
                <h2 id={titleId}>{localize('Range Trader Activity')}</h2>
                <form method='dialog'>
                    <button type='submit' className='range-btn range-btn--ghost' aria-label={localize('Close activity drawer')}>
                        <X size={20} aria-hidden='true' />
                    </button>
                </form>
            </header>
            <nav className='range-activity__sections' aria-label={localize('Activity views')}>
                {sections.map(({ id, label }) => (
                    <button type='button' key={id} aria-pressed={section === id}
                        className={`range-btn range-btn--${section === id ? 'primary' : 'ghost'}`}
                        onClick={() => setSection(id)}>
                        {localize(label)}
                    </button>
                ))}
            </nav>
            <div className='range-activity__content'>
                {busy && !notice && <p role='status'>{localize('Checking Range Trader…')}</p>}
                {notice && <p role='status' className={`range-message range-message--${notice.tone}`}>{notice.text}</p>}
                {onReconnect && (
                    <button type='button' className='range-btn range-btn--primary' disabled={busy} onClick={onReconnect}>
                        {localize('Reconnect to Deriv')}
                    </button>
                )}
                {!session && <p>{localize('Start a Range Trader session to see activity for the selected account.')}</p>}
                {session && section === 'summary' && (
                    <>
                        <p><strong>{session.name}</strong> · {session.status.replace(/_/g, ' ')}</p>
                        {session.last_error && <p className='range-message range-message--error'>{session.last_error}</p>}
                        <dl className='range-activity__stats'>
                            <div><dt>{localize('Trades')}</dt><dd>{session.trade_count}</dd></div>
                            <div><dt>{localize('Won')}</dt><dd>{session.win_count}</dd></div>
                            <div><dt>{localize('Lost')}</dt><dd>{session.loss_count}</dd></div>
                            <div><dt>{localize('Profit / loss')}</dt><dd>{formatMoney(session.cumulative_pl, session.currency)}</dd></div>
                        </dl>
                    </>
                )}
                {session && section === 'transactions' && (
                    <>
                        {error && <p role='status' className='range-message range-message--error'>{error}</p>}
                        {!error && transactions === null && <p role='status'>{localize('Loading transactions…')}</p>}
                        {!error && transactions?.length === 0 && <p>{localize('No transactions for this session yet.')}</p>}
                        <ul className='range-activity__list'>
                            {transactions?.map(trade => (
                                <li key={trade.id}>
                                    <strong>{trade.symbol} · {trade.contract_type}</strong>
                                    <span>{trade.status} · {formatMoney(trade.stake, trade.currency)}</span>
                                    {trade.profit !== null && <span>{localize('Profit / loss')}: {formatMoney(trade.profit, trade.currency)}</span>}
                                    <small>{trade.broker_contract_id}{trade.purchase_time_utc && ` · ${formatTime(trade.purchase_time_utc)}`}</small>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
                {session && section === 'journal' && (
                    <>
                        {journal.length === 0 && <p>{localize('No journal entries for this session yet.')}</p>}
                        <ul className='range-activity__list'>
                            {journal.map(entry => (
                                <li key={entry.id}>
                                    <strong>{entry.kind.replace(/_/g, ' ')}</strong>
                                    <span>{formatTime(entry.at_utc)}{entry.symbol && ` · ${entry.symbol}`}</span>
                                    {entry.profit !== null && <span>{formatMoney(entry.profit, session.currency)}</span>}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
            </div>
        </dialog>
    );
};

export default RangeActivityDrawer;

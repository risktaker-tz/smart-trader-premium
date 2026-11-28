import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { localize } from '@deriv-com/translations';
import { premiumRequest } from '@/utils/premium/api';
import '../../components/premium/premium.scss';

type TJournalEntry = {
    id: string;
    loginid: string | null;
    broker_contract_id: string | null;
    symbol: string | null;
    contract_type: string | null;
    duration_label: string | null;
    prediction: string | null;
    stake: number | null;
    payout: number | null;
    profit: number | null;
    currency: string | null;
    mode: string;
    purchased_at: string | null;
    settled_at: string | null;
    notes: string | null;
};

type TJournalTotals = {
    stake: number;
    payout: number;
    net_pl: number;
    wins: number;
    losses: number;
    breakeven: number;
};

const money = (value: number | null | undefined, currency?: string | null) => {
    if (value == null) return '—';
    const formatted = Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? `${formatted} ${currency}` : formatted;
};

const signedClass = (value: number | null | undefined) =>
    value == null ? '' : value > 0 ? 'pl-positive' : value < 0 ? 'pl-negative' : '';

const TradingJournalPage = () => {
    const [entries, setEntries] = useState<TJournalEntry[]>([]);
    const [totals, setTotals] = useState<TJournalTotals | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [page, setPage] = useState(1);
    const [total, setTotal] = useState(0);
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [symbolFilter, setSymbolFilter] = useState('');
    const [modeFilter, setModeFilter] = useState('');
    const pageSize = 50;

    const load = useCallback(
        async (targetPage = page) => {
            setLoading(true);
            setError('');
            try {
                const query: Record<string, string> = { page: String(targetPage), page_size: String(pageSize) };
                if (from) query.from = new Date(from).toISOString();
                if (to) query.to = new Date(to).toISOString();
                if (symbolFilter) query.symbol = symbolFilter;
                if (modeFilter) query.mode = modeFilter;
                const response = await premiumRequest<{
                    entries: TJournalEntry[];
                    totals: TJournalTotals;
                    total: number;
                }>('/journal', { query });
                if (!response.ok) throw new Error(response.error || 'Failed to load journal');
                setEntries(response.data?.entries || []);
                setTotals(response.data?.totals || null);
                setTotal(response.data?.total || 0);
            } catch (err) {
                setError((err as Error)?.message || 'Failed to load journal');
            } finally {
                setLoading(false);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [from, to, symbolFilter, modeFilter]
    );

    useEffect(() => {
        load(page);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [from, to, symbolFilter, modeFilter, page]);

    const exportCsv = async () => {
        const query: Record<string, string> = { format: 'csv', page: '1', page_size: '200' };
        if (from) query.from = new Date(from).toISOString();
        if (to) query.to = new Date(to).toISOString();
        const response = await premiumRequest<{ csv: string }>('/journal', { query });
        if (response.data?.csv) {
            const blob = new Blob([response.data.csv], { type: 'text/csv' });
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `smart-traders-premium-journal-${new Date().toISOString().slice(0, 10)}.csv`;
            anchor.click();
            URL.revokeObjectURL(url);
        }
    };

    const clearJournal = async () => {
        if (!window.confirm(localize('Clear your entire journal? Deleted records cannot be restored. Audit and broker records are retained.'))) {
            return;
        }
        const response = await premiumRequest('/journal', { method: 'DELETE', body: {} });
        if (response.ok) {
            setPage(1);
            load(1);
        } else {
            setError(response.error || 'Failed to clear journal');
        }
    };

    const pages = Math.max(1, Math.ceil(total / pageSize));
    const summary = useMemo(() => {
        if (!totals) return null;
        return (
            <div className='premium-kpis'>
                <div className='premium-kpi'>
                    <div className='premium-kpi__label'>{localize('Net P/L (page)')}</div>
                    <div className={`premium-kpi__value ${signedClass(totals.net_pl)}`}>{money(totals.net_pl)}</div>
                </div>
                <div className='premium-kpi'>
                    <div className='premium-kpi__label'>{localize('Wins')}</div>
                    <div className='premium-kpi__value'>{totals.wins}</div>
                </div>
                <div className='premium-kpi'>
                    <div className='premium-kpi__label'>{localize('Losses')}</div>
                    <div className='premium-kpi__value'>{totals.losses}</div>
                </div>
                <div className='premium-kpi'>
                    <div className='premium-kpi__label'>{localize('Breakeven')}</div>
                    <div className='premium-kpi__value'>{totals.breakeven}</div>
                </div>
                <div className='premium-kpi'>
                    <div className='premium-kpi__label'>{localize('Staked (page)')}</div>
                    <div className='premium-kpi__value'>{money(totals.stake)}</div>
                </div>
            </div>
        );
    }, [totals]);

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>{localize('Trading Journal')}</h2>
                    <p className='premium-page__hint'>
                        {localize(
                            'Persistent record of your trades with actual signed P/L. Negative values are real losses; zero is breakeven.'
                        )}
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <button className='premium-btn premium-btn--ghost' onClick={exportCsv}>
                        <Download size={14} /> {localize('Export CSV')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' onClick={clearJournal}>
                        <Trash2 size={14} /> {localize('Clear journal')}
                    </button>
                </div>
            </div>
            {summary}
            <div className='premium-filters'>
                <input type='date' value={from} onChange={e => { setPage(1); setFrom(e.target.value); }} aria-label={localize('From date')} />
                <input type='date' value={to} onChange={e => { setPage(1); setTo(e.target.value); }} aria-label={localize('To date')} />
                <input
                    placeholder={localize('Symbol')}
                    value={symbolFilter}
                    onChange={e => { setPage(1); setSymbolFilter(e.target.value); }}
                />
                <select value={modeFilter} onChange={e => { setPage(1); setModeFilter(e.target.value); }} aria-label={localize('Mode')}>
                    <option value=''>{localize('All modes')}</option>
                    <option value='supervised'>{localize('Supervised')}</option>
                    <option value='autonomous'>{localize('Autonomous')}</option>
                </select>
            </div>
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}
            <div className='premium-table-wrap'>
                <table className='premium-table'>
                    <thead>
                        <tr>
                            <th>{localize('Purchased')}</th>
                            <th>{localize('Symbol')}</th>
                            <th>{localize('Contract')}</th>
                            <th>{localize('Duration')}</th>
                            <th>{localize('Prediction')}</th>
                            <th>{localize('Stake')}</th>
                            <th>{localize('Payout')}</th>
                            <th>{localize('P/L')}</th>
                            <th>{localize('Mode')}</th>
                            <th>{localize('Broker contract')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && (
                            <tr>
                                <td colSpan={10}>{localize('Loading…')}</td>
                            </tr>
                        )}
                        {!loading && entries.length === 0 && (
                            <tr>
                                <td colSpan={10}>{localize('No journal entries yet.')}</td>
                            </tr>
                        )}
                        {!loading &&
                            entries.map(entry => (
                                <tr key={entry.id}>
                                    <td>{entry.purchased_at ? new Date(entry.purchased_at).toLocaleString() : '—'}</td>
                                    <td>{entry.symbol || '—'}</td>
                                    <td>{entry.contract_type || '—'}</td>
                                    <td>{entry.duration_label || '—'}</td>
                                    <td>{entry.prediction || '—'}</td>
                                    <td>{money(entry.stake, entry.currency)}</td>
                                    <td>{money(entry.payout, entry.currency)}</td>
                                    <td className={signedClass(entry.profit)}>{money(entry.profit, entry.currency)}</td>
                                    <td>
                                        <span className={`premium-chip ${entry.mode === 'autonomous' ? 'premium-chip--sold' : 'premium-chip--open'}`}>
                                            {entry.mode}
                                        </span>
                                    </td>
                                    <td>{entry.broker_contract_id || '—'}</td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center' }}>
                <button className='premium-btn premium-btn--ghost' disabled={page <= 1} onClick={() => setPage(p => p - 1)}>
                    ←
                </button>
                <span className='premium-page__hint'>
                    {localize('Page')} {page}/{pages}
                </span>
                <button className='premium-btn premium-btn--ghost' disabled={page >= pages} onClick={() => setPage(p => p + 1)}>
                    →
                </button>
            </div>
        </div>
    );
};

export default TradingJournalPage;

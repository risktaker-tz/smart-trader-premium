import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronRight, NotebookTabs } from 'lucide-react';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { useStore } from '@/hooks/useStore';
import { premiumRequest } from '@/utils/premium/api';
import { isVerifiedPremiumDerivAccount, premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import {
    JOURNAL_ARCHIVE_CHANGED, readJournalArchive, scheduleJournalSync, toBrowserJournalTrade, writeJournalArchive,
} from '@/utils/premium/trading-journal-browser';
import {
    contractFamily, dateKey, daysWithActivity, finite, journalTotals, mergeJournalTrades, type JournalMode,
    type JournalTrade, tradeKey,
} from '@/utils/premium/trading-journal-data';
import './trading-journal.scss';

type Cursor = { at: string; id: string };
type History = { trades: JournalTrade[]; next: Cursor | null; hidden?: string[] };
type Props = { initialMode?: JournalMode };

const money = (value: number | null, currency: string, signed = false) => {
    const amount = finite(value);
    if (amount == null) return 'Not recorded';
    return [amount.toLocaleString(undefined, {
        minimumFractionDigits: 2, maximumFractionDigits: 8, signDisplay: signed ? 'exceptZero' : 'auto',
    }), currency].filter(Boolean).join(' ');
};
const labelDate = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined,
    { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const pl = (value: number | null) => value == null || Number(value) === 0 ? '' : Number(value) > 0 ? 'journal-profit' : 'journal-loss';
const family = (t: JournalTrade) =>
    /^(BOOM|CRASH)/i.test(t.symbol) && contractFamily(t.contractType) === 'Rise / Fall' ? 'Rise / Fall Boom & Crash'
        : t.symbol === 'frxXAUUSD' && contractFamily(t.contractType) === 'Rise / Fall' ? 'Rise / Fall Gold' : contractFamily(t.contractType);

export default function TradingJournal({ initialMode = 'real' }: Props) {
    const { state, me } = usePremiumAccess();
    if (state !== 'approved' || !me?.profile.id) return <p className='premium-trading-journal'>Active Premium access is required.</p>;
    return <MemberJournal key={me.profile.id} profile={me.profile.id} initialMode={initialMode} />;
}

function MemberJournal({ profile, initialMode }: { profile: string; initialMode: JournalMode }) {
    const { client, transactions } = useStore();
    const loginid = client.loginid;
    const [mode, setMode] = useState<JournalMode>(initialMode);
    const [server, setServer] = useState<JournalTrade[]>([]);
    const [hidden, setHidden] = useState(new Set<string>());
    const [managing, setManaging] = useState(false);
    const [showHidden, setShowHidden] = useState(false);
    const [selection, setSelection] = useState(new Set<string>());
    const [manageLimit, setManageLimit] = useState(12);
    const [saving, setSaving] = useState(false);
    const [manageError, setManageError] = useState('');
    const [lastChange, setLastChange] = useState<{ action: 'hide' | 'restore'; rows: JournalTrade[] } | null>(null);
    const [browser, setBrowser] = useState(() => readJournalArchive(profile));
    const [next, setNext] = useState<Cursor | null>(null);
    const [requesting, setRequesting] = useState(false);
    const [error, setError] = useState('');
    const [view, setView] = useState<string | null>(null);
    const [pickedDay, setPickedDay] = useState('');
    const [dayLimit, setDayLimit] = useState(6);
    const [account, setAccount] = useState('');
    const request = useRef(0);
    const inFlight = useRef(false);
    const top = useRef<HTMLHeadingElement>(null);
    const load = useCallback(async (cursor?: Cursor) => {
        if (inFlight.current) return;
        const gen = ++request.current;
        inFlight.current = true;
        setRequesting(true);
        setError('');
        try {
            const result = await premiumRequest<History>('/trading-journal', {
                query: cursor ? { before: cursor.at, before_id: cursor.id } : undefined,
            });
            if (gen !== request.current) return;
            if (!result.ok || !result.data || !Array.isArray(result.data.trades)) {
                if ([401, 403].includes(result.status)) { setServer([]); setNext(null); }
                setError('Server history is unavailable. Any records on this device are still shown.');
                return;
            }
            const rows = result.data.trades;
            setServer(old => cursor ? [...old, ...rows] : rows);
            setNext(result.data.next);
            if (!cursor && result.data.hidden) setHidden(new Set(result.data.hidden));
        } finally {
            if (gen === request.current) { inFlight.current = false; setRequesting(false); }
        }
    }, []);
    useEffect(() => {
        void load();
        scheduleJournalSync(profile);
        const online = () => scheduleJournalSync(profile);
        window.addEventListener('online', online);
        return () => {
            ++request.current; inFlight.current = false;
            window.removeEventListener('online', online);
        };
    }, [load, profile]);
    useEffect(() => {
        const sync = () => setBrowser(readJournalArchive(profile));
        window.addEventListener(JOURNAL_ARCHIVE_CHANGED, sync);
        window.addEventListener('storage', sync);
        return () => {
            window.removeEventListener(JOURNAL_ARCHIVE_CHANGED, sync);
            window.removeEventListener('storage', sync);
        };
    }, [profile]);
    useEffect(() => {
        // Seed from the authenticated account’s existing drawer cache. Future
        // transactions are archived separately before the drawer can be cleared.
        if (!loginid || typeof client.is_virtual !== 'boolean' ||
            !isVerifiedPremiumDerivAccount(localStorage.getItem(premiumDerivKey('authToken')), loginid)) return;
        const kind = client.is_virtual ? 'demo' : 'real';
        const rows = (transactions?.transactions ?? []).flatMap(row => {
            if (!row.data || typeof row.data !== 'object') return [];
            const contract = row.data;
            if (contract.accountID && String(contract.accountID) !== loginid) return [];
            const trade = toBrowserJournalTrade(contract as Record<string, unknown>, loginid.toUpperCase(), kind,
                Boolean(contract.is_completed), contract.run_id);
            return trade ? [trade] : [];
        });
        writeJournalArchive(profile, rows);
    }, [profile, loginid, client, transactions]);

    const merged = useMemo(() => mergeJournalTrades(server, browser), [server, browser]);
    const available = useMemo(() => merged.filter(t => t.mode === mode), [merged, mode]);
    const accounts = [...new Set(available.map(t => t.account))];
    const accountTrades = account ? available.filter(t => t.account === account) : available;
    const scoped = accountTrades.filter(t => !hidden.has(tradeKey(t)));
    const manageRows = accountTrades.filter(t => hidden.has(tradeKey(t)) === showHidden);
    const selectedRows = manageRows.filter(t => selection.has(tradeKey(t)));
    const allSelected = manageRows.length > 0 && selectedRows.length === manageRows.length;
    const editVisibility = async (action: 'hide' | 'restore', rows: JournalTrade[], undo = false) => {
        if (saving || !rows.length) return;
        setSaving(true); setManageError('');
        const changed: JournalTrade[] = [];
        try {
            for (let offset = 0; offset < rows.length; offset += 100) {
                const batch = rows.slice(offset, offset + 100);
                const result = await premiumRequest<{ accepted: string[] }>('/trading-journal', {
                    method: 'POST', body: { action, trades: batch.map(t => ({ account: t.account, contractId: t.contractId })) },
                });
                if (!result.ok || !result.data) {
                    setManageError('Some records could not be updated. Please try again.');
                    break;
                }
                const accepted = new Set(result.data.accepted);
                changed.push(...batch.filter(t => accepted.has(tradeKey(t))));
                if (accepted.size < batch.length) setManageError('Some records could not be updated.');
            }
        } finally {
            if (changed.length) {
                setHidden(old => {
                    const updated = new Set(old);
                    for (const t of changed) if (action === 'hide') updated.add(tradeKey(t)); else updated.delete(tradeKey(t));
                    return updated;
                });
                setSelection(new Set());
                setLastChange(undo ? null : { action, rows: changed });
            }
            setSaving(false);
        }
    };
    const toggleSelected = (trade: JournalTrade) => {
        setSelection(old => {
            const next = new Set(old), k = tradeKey(trade);
            if (next.has(k)) next.delete(k); else next.add(k);
            return next;
        });
    };
    const groups = new Map<string, JournalTrade[]>();
    for (const trade of scoped) {
        const name = family(trade);
        groups.set(name, [...(groups.get(name) ?? []), trade]);
    }
    const chronological = daysWithActivity(!view || view === 'general' ? scoped : groups.get(view) ?? []);
    const active = chronological.find(([day]) => day === pickedDay) ?? chronological[0];
    const changeView = (value: string | null) => {
        setView(value); setPickedDay(''); setDayLimit(6);
        window.requestAnimationFrame(() => top.current?.focus());
    };
    const changeMode = (value: JournalMode) => { setMode(value); setAccount(''); setPickedDay(''); setDayLimit(6); setView(null); setSelection(new Set()); setLastChange(null); setManageLimit(12); };

    return <main className='premium-trading-journal' aria-label='Trading Journal'>
        {view && <button type='button' className='journal-link' onClick={() => changeView(null)}>
            <ArrowLeft size={17} aria-hidden='true' /> Trading Journal
        </button>}
        <header className='journal-header'>
            <div>
                <h1 tabIndex={-1} ref={top}>{managing ? 'Manage journal' : view === 'general' ? 'General Journal' : view || 'Trading Journal'}</h1>
                <p>{view === 'general' ? 'Daily activity across all your traded contracts.' : view
                    ? 'Your trading activity for this contract type.' : 'Your private record of trades and sessions.'}</p>
            </div>
            <div className='journal-controls'>
                <button type='button' className='journal-link' disabled={requesting || saving} onClick={() => { void load(); }}>Refresh journal</button>
                <button type='button' className='journal-link' disabled={saving} onClick={() => {
                    setManaging(v => !v); setSelection(new Set()); setShowHidden(false); setManageLimit(12);
                }}>{managing ? 'Back to journal' : 'Manage records'}</button>
            </div>
        </header>

        <div className='journal-modes' role='group' aria-label='Journal account type'>
            <button type='button' disabled={saving} aria-pressed={mode === 'real'} onClick={() => changeMode('real')}>Real journal</button>
            <button type='button' disabled={saving} aria-pressed={mode === 'demo'} onClick={() => changeMode('demo')}>Demo journal</button>
        </div>
        {accounts.length > 1 && <label className='journal-account'>Journal account
            <select disabled={saving} value={account} onChange={e => { setAccount(e.target.value); setPickedDay(''); setSelection(new Set()); setManageLimit(12); }}>
                <option value=''>All {mode === 'real' ? 'Real' : 'Demo'} accounts</option>
                {accounts.map(a => <option key={a} value={a}>Account ending {a.slice(-4)}</option>)}
            </select>
        </label>}
        {error && <p className='journal-notice' role='status'>{error}</p>}
        {requesting && !scoped.length && <p role='status'>Loading your journal…</p>}

        {manageError && <p className='journal-notice' role='alert'>{manageError}</p>}
        {lastChange && <div className='journal-notice'>
            <span role='status'>{lastChange.rows.length} {lastChange.rows.length === 1 ? 'record' : 'records'} {lastChange.action === 'hide' ? 'hidden' : 'restored'}.</span>
            <button type='button' className='journal-link' disabled={saving}
                onClick={() => { void editVisibility(lastChange.action === 'hide' ? 'restore' : 'hide', lastChange.rows, true); }}>Undo</button>
        </div>}
        {managing ? <section className='journal-report' aria-label='Manage journal records'>
            <p>Hiding only affects the journal view. Your Deriv trade history is unchanged.</p>
            <div className='journal-controls'>
                <button type='button' className='journal-link' disabled={saving} aria-pressed={showHidden} onClick={() => {
                    setShowHidden(v => !v); setSelection(new Set()); setManageLimit(12);
                }}>{showHidden ? 'Show visible records' : 'Show hidden records'}</button>
                {!!manageRows.length && <>
                    <button type='button' className='journal-link' disabled={saving} onClick={() =>
                        setSelection(allSelected ? new Set() : new Set(manageRows.map(tradeKey)))}>
                        {allSelected ? 'Deselect all' : `Select all (${manageRows.length})`}
                    </button>
                    <button type='button' className='journal-link' disabled={saving || !selectedRows.length}
                        onClick={() => { void editVisibility(showHidden ? 'restore' : 'hide', selectedRows); }}>
                        {showHidden ? 'Restore selected' : 'Hide selected'}{selectedRows.length ? ` (${selectedRows.length})` : ''}
                    </button>
                </>}
            </div>
            {!manageRows.length && <p>No {showHidden ? 'hidden' : 'visible'} records in the loaded history.</p>}
            {manageRows.slice(0, manageLimit).map(t => <div className='journal-card journal-manage-row' key={tradeKey(t)}>
                <label>
                    <input type='checkbox' disabled={saving} checked={selection.has(tradeKey(t))}
                        onChange={() => toggleSelected(t)} aria-label={`Select journal trade ${t.contractId}`} />
                    <span><strong>{family(t)} {t.symbol}</strong><small>{labelDate(dateKey(t.purchasedAt))} · Contract {t.contractId}</small></span>
                </label>
                <button type='button' className='journal-link' disabled={saving} onClick={() => {
                    void editVisibility(showHidden ? 'restore' : 'hide', [t]);
                }}>{showHidden ? 'Restore' : 'Hide'}</button>
            </div>)}
            {manageRows.length > manageLimit && <button type='button' className='journal-link' onClick={() => setManageLimit(v => v + 12)}>Show more records</button>}
        </section> : !view ? <>
            <button type='button' className='journal-card journal-general' onClick={() => changeView('general')}>
                <span className='journal-icon'><CalendarDays size={23} aria-hidden='true' /></span>
                <span><span className='journal-tag'>By date</span><strong>General Journal</strong>
                    <span>See every day you traded across all contract types. Days with no activity are skipped.</span>
                    {active && <small>Latest: {labelDate(active[0])}</small>}
                </span>
                <ChevronRight size={20} aria-hidden='true' />
            </button>
            <section aria-labelledby='journal-families' className='journal-family-section'>
                <h2 id='journal-families'>By contract type</h2>
                <p>Only contract types you’ve traded are shown.</p>
                <div className='journal-family-grid'>
                    {[...groups].map(([name, rows]) => {
                        const totals = journalTotals(rows);
                        return <button type='button' className='journal-card journal-family' key={name} onClick={() => changeView(name)}>
                            <span className='journal-icon'><ChartNoAxesCombined size={20} aria-hidden='true' /></span>
                            <span><strong>{name}</strong><small>{rows.length} trades · {totals.wins} wins · {totals.losses} losses</small></span>
                            <span className='journal-family-pl'><Amounts values={totals.currencies} /></span>
                            <ChevronRight size={17} aria-hidden='true' />
                        </button>;
                    })}
                </div>
            </section>
        </> : <>
            <section aria-label='Days with activity' className='journal-days'>
                {chronological.slice(0, dayLimit).map(([day, rows]) =>
                    <button className='journal-card journal-day' type='button' key={day}
                        aria-pressed={day === active?.[0]} onClick={() => setPickedDay(day)}>
                        <CalendarDays size={18} aria-hidden='true' /><strong>{labelDate(day)}</strong>
                        <small>{rows.length} {rows.length === 1 ? 'contract' : 'contracts'}</small>
                        <ChevronRight size={17} aria-hidden='true' />
                    </button>)}
                {chronological.length > dayLimit && <button type='button' className='journal-link'
                    onClick={() => setDayLimit(n => n + 6)}>Show more days</button>}
            </section>
            {active && <DayReport key={active[0]} day={active[0]} trades={active[1]} />}
        </>}
        {!managing && !requesting && !active && <p className='journal-notice'>No {mode === 'real' ? 'Real' : 'Demo'} activity is available in the loaded history.</p>}
        {next && <div className='journal-notice'>
            <span>Totals reflect loaded history.</span>
            <button type='button' className='journal-link' disabled={requesting} onClick={() => { void load(next); }}>Load older records</button>
        </div>}
        <p className='journal-note'>Settled browser trades sync to your journal when connected. Open browser trades stay on this device until settlement.
            Missing broker prices or recovery details are not estimated.</p>
    </main>;
}

function Amounts({ values }: { values: Map<string, number> }) {
    const entries = [...values];
    return entries.length ? <>{entries.map(([currency, amount]) => <span key={currency} className={pl(amount)}>
        {money(amount, currency, true)}
    </span>)}</> : <span>—</span>;
}

function DayReport({ day, trades }: { day: string; trades: JournalTrade[] }) {
    const totals = journalTotals(trades, day);
    const sessions = new Map<string, JournalTrade[]>();
    for (const trade of [...trades].reverse()) {
        const k = `${trade.account}:${trade.session ?? tradeKey(trade)}`;
        sessions.set(k, [...(sessions.get(k) ?? []), trade]);
    }
    return <section className='journal-report' aria-label={`Daily report: ${labelDate(day)}`}>
        <div className='journal-kpis'>
            <div className='journal-card'><small>Net realized P&amp;L</small><strong><Amounts values={totals.currencies} /></strong></div>
            <div className='journal-card'><small>Settled</small><strong>{totals.settled}</strong></div>
            <div className='journal-card'><small>Outcomes</small><strong>{totals.wins} W / {totals.losses} L</strong><small>{totals.flat} breakeven</small></div>
        </div>
        <header className='journal-section-header'><h2>Session timeline</h2><span>{timezone()}</span></header>
        {[...sessions].reverse().map(([key, rows], index) => {
            const first = rows[0];
            const single = rows.length === 1 && !first.session;
            const summary = journalTotals(rows, day);
            return <details className='journal-card journal-session' key={key} open={index === 0 || undefined}>
                <summary>
                    <NotebookTabs size={19} aria-hidden='true' />
                    <span><strong>{family(first)}{first.symbol ? ` · ${first.symbol}` : ''}</strong>
                        <small>{single ? 'Trade' : `${rows.length} trades · Session ${first.session?.slice(-6)}`}
                            {' · '}{first.workspace || first.source}{' · Account ending '}{first.account.slice(-4)}</small></span>
                    <span className='journal-session-pl'><Amounts values={summary.currencies} /></span>
                </summary>
                {rows.map(t => <TradeEvent key={tradeKey(t)} trade={t} day={day} />)}
            </details>;
        })}
    </section>;
}

function TradeEvent({ trade: t, day }: { trade: JournalTrade; day: string }) {
    const isDaySettled = t.settledAt && dateKey(t.settledAt) === day;
    const isDayPurchased = dateKey(t.purchasedAt) === day;
    const result = finite(t.profit);
    const outcome = !isDaySettled ? 'Purchased' : result == null ? 'Settled' : result > 0 ? 'Win' : result < 0 ? 'Loss' : 'Breakeven';
    return <article className='journal-event'>
        <header>
            <span className={`journal-tag ${isDaySettled ? pl(result) : ''}`}>{outcome}</span>
            <strong>{t.recovery ? `Recovery #${t.recovery}` : isDayPurchased && isDaySettled ? 'Entry & settlement' : isDaySettled ? 'Settlement' : 'Entry'}</strong>
            {isDaySettled && <strong className={pl(result)}>{money(result, t.currency, true)}</strong>}
        </header>
        <div className='journal-event-meta'>
            <span>Stake: {money(t.stake, t.currency)}</span>
            {isDayPurchased && <span>Opened: {clock(t.purchasedAt)}</span>}
            {isDaySettled && t.settledAt && <span>Settled: {clock(t.settledAt)}</span>}
            {t.duration && <span>Duration: {t.duration}</span>}
        </div>
        <div className='journal-event-meta'>
            <span>Entry price: {t.entry ?? 'Not recorded'}</span>
            {isDaySettled && <span>Exit price: {t.exit ?? 'Not recorded'}</span>}
        </div>
        {isDaySettled && t.action && <p className='journal-notice'><BookOpen size={16} aria-hidden='true' /> <strong>Server action:</strong> {t.action}</p>}
    </article>;
}

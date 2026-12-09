import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CalendarDays, ChartNoAxesCombined, ChevronRight, NotebookTabs } from 'lucide-react';
import { usePremiumAccess } from '@/components/premium/premium-context';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { observer } from '@/external/bot-skeleton/utils/observer';
import { premiumRequest } from '@/utils/premium/api';
import { isVerifiedPremiumDerivAccount, premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import {
    JOURNAL_ARCHIVE_CHANGED, readJournalArchive, resolveLiveJournalSettlement, scheduleJournalSync, toBrowserJournalTrade, writeJournalArchive,
} from '@/utils/premium/trading-journal-browser';
import {
    dateKey, dayBounds, daysWithActivity, finite, journalFamily as family, journalTotals, mergeJournalTrades, occurrenceVisible,
    type JournalDayDeletion, type JournalMode,
    type JournalTrade, tradeKey,
} from '@/utils/premium/trading-journal-data';
import './trading-journal.scss';

type Cursor = { at: string; id: string };
type History = { trades: JournalTrade[]; next: Cursor | null; hidden?: string[]; deletedDays?: JournalDayDeletion[] };
type Props = { activeMode?: JournalMode };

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
export default function TradingJournal({ activeMode }: Props) {
    const { state, me } = usePremiumAccess();
    if (state !== 'approved' || !me?.profile.id) return <p className='premium-trading-journal'>Active Premium access is required.</p>;
    return <MemberJournal key={me.profile.id} profile={me.profile.id} activeMode={activeMode} />;
}

function MemberJournal({ profile, activeMode }: Props & { profile: string }) {
    const { client, transactions } = useStore();
    const loginid = client.loginid;
    const [mode, setMode] = useState<JournalMode>(activeMode ?? 'real');
    const [lastActiveMode, setLastActiveMode] = useState(activeMode);
    const [server, setServer] = useState<JournalTrade[]>([]);
    const [detailRows, setDetailRows] = useState<JournalTrade[]>([]);
    const [hidden, setHidden] = useState(new Set<string>());
    const [deletedDays, setDeletedDays] = useState<JournalDayDeletion[]>([]);
    const [managing, setManaging] = useState(false);
    const [showHidden, setShowHidden] = useState(false);
    const [selection, setSelection] = useState(new Set<string>());
    const [manageLimit, setManageLimit] = useState(12);
    const [saving, setSaving] = useState(false);
    const [manageError, setManageError] = useState('');
    const [lastChange, setLastChange] = useState<{ action: 'hide' | 'restore'; rows: JournalTrade[] } | null>(null);
    const [browser, setBrowser] = useState(() => readJournalArchive(profile));
    const [live, setLive] = useState<JournalTrade[]>([]);
    const [next, setNext] = useState<Cursor | null>(null);
    const [requesting, setRequesting] = useState(false);
    const [error, setError] = useState('');
    const [view, setView] = useState<string | null>(null);
    const [pickedDay, setPickedDay] = useState('');
    const [dayFetch, setDayFetch] = useState<{ day: string; busy: boolean; error: boolean } | null>(null);
    const [retryDay, setRetryDay] = useState(0);
    const [dayDeleting, setDayDeleting] = useState(false);
    const [account, setAccount] = useState('');
    // Component is keyed by the member ID; neither rows nor edits survive an identity change.
    const recentDays = useRef(new Map<string, number>());
    const hiddenEdits = useRef(new Map<string, { hidden: boolean; revision: number }>());
    const hideRevision = useRef(0);
    const deletionKey = (r: JournalDayDeletion) => JSON.stringify([r.from, r.until, r.mode, r.account, r.family]);
    const request = useRef(0);
    const inFlight = useRef(false);
    const top = useRef<HTMLHeadingElement>(null);
    const historySentinel = useRef<HTMLDivElement>(null);
    const changeMode = (value: JournalMode) => {
        setMode(value); setAccount(''); setPickedDay(''); setView(null); setSelection(new Set()); setLastChange(null); setManageLimit(12);
    };

    // Ignore temporarily unknown account metadata and keep a manual view until the
    // workspace's resolved account type actually changes. Reset scope before it renders.
    if (activeMode && activeMode !== lastActiveMode) {
        setLastActiveMode(activeMode);
        if (mode !== activeMode) changeMode(activeMode);
    }
    const load = useCallback(async (cursor?: Cursor) => {
        if (inFlight.current) return;
        const gen = ++request.current;
        const hideAtStart = hideRevision.current;
        inFlight.current = true;
        setRequesting(true);
        setError('');
        try {
            const result = await premiumRequest<History>('/trading-journal', {
                query: cursor ? { before: cursor.at, before_id: cursor.id } : undefined,
            });
            if (gen !== request.current) return;
            if (!result.ok || !result.data || !Array.isArray(result.data.trades)) {
                if ([401, 403].includes(result.status)) {
                    setServer([]); setDetailRows([]); setNext(null); setPickedDay('');
                    recentDays.current.clear();
                }
                setError('Server history is unavailable. Any records on this device are still shown.');
                return;
            }
            const rows = result.data.trades;
            setServer(old => cursor ? [...old, ...rows] : rows);
            setNext(result.data.next);
            if (!cursor && result.data.hidden) {
                const nextHidden = new Set(result.data.hidden);
                for (const [key, edit] of hiddenEdits.current) {
                    if (edit.revision <= hideAtStart) continue;
                    if (edit.hidden) nextHidden.add(key); else nextHidden.delete(key);
                }
                setHidden(nextHidden);
            }
            if (!cursor && result.data.deletedDays) {
                // Deletes are permanent; a GET started before the acknowledgement
                // must not remove its rule and bring the deleted rows back.
                const rules = result.data.deletedDays;
                setDeletedDays(previous => [...new Map([...rules, ...previous].map(rule => [deletionKey(rule), rule])).values()]);
            }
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

    const merged = useMemo(() => mergeJournalTrades([...server, ...detailRows], [...live, ...browser]),
        [server, detailRows, live, browser]);
    const journalRows = useRef(merged);
    const recoverFromBroker = useRef<((rows: JournalTrade[]) => void) | null>(null);
    journalRows.current = merged;
    useEffect(() => {
        if (!loginid) return;
        const account = loginid.toUpperCase();
        const token = localStorage.getItem(premiumDerivKey('authToken'));
        if (!isVerifiedPremiumDerivAccount(token, account)) return;
        let active = true;
        const inFlight = new Set<string>();
        const valid = (api: typeof api_base.api) => active && api && api === api_base.api &&
            api_base.is_authorized && api_base.account_id.toUpperCase() === account &&
            localStorage.getItem(premiumDerivKey('authToken')) === token;
        const pendingRow = (id: string) => journalRows.current.find(t => t.account.toUpperCase() === account &&
            t.contractId === id && (!t.settledAt || finite(t.profit) === null));
        const apply = (contract: Record<string, unknown>) => {
            const known = pendingRow(String(contract.contract_id));
            if (!known) return;
            const result = resolveLiveJournalSettlement(contract, known);
            if (!result) return;
            setLive(old => mergeJournalTrades([], [result, ...old]));
            // Existing archive/sync behavior is unchanged. Server-owned entries
            // use a view-only overlay until the existing history catches up.
            if (known.source === 'Browser') writeJournalArchive(profile, [result]);
        };
        const pushed = (event: { api: typeof api_base.api; account: string; contract: Record<string, unknown> }) => {
            if (event.account.toUpperCase() === account && valid(event.api)) apply(event.contract);
        };
        const read = async (id: string) => {
            const api = api_base.api;
            const contractId = Number(id);
            if (!pendingRow(id) || !api || !valid(api) || inFlight.has(id) ||
                !Number.isSafeInteger(contractId) || contractId < 1) return;
            inFlight.add(id);
            try {
                const result = await api.send({ proposal_open_contract: 1, contract_id: contractId });
                if (!result?.error && valid(api) && String(result.proposal_open_contract?.contract_id) === id)
                    apply(result.proposal_open_contract);
            } catch { /* Keep unresolved trades pending when the broker is unavailable. */ }
            finally { inFlight.delete(id); }
        };
        const sold = (event: { source?: string; contract_id?: string | number }) => {
            if (event.source === 'transaction') void read(String(event.contract_id));
        };
        const recovered = new Set<string>();
        recoverFromBroker.current = rows => {
            if (!valid(api_base.api)) return;
            // Reopening the journal can recover a recent missed push. This is
            // a bounded one-time read per contract, not a poll or a trade action.
            const cutoff = Date.now() - 24 * 60 * 60 * 1000;
            for (const row of rows) {
                if (recovered.size >= 6) break;
                if (row.account.toUpperCase() !== account || Date.parse(row.purchasedAt) < cutoff ||
                    !pendingRow(row.contractId) || recovered.has(row.contractId)) continue;
                recovered.add(row.contractId);
                void read(row.contractId);
            }
        };
        observer.register('premium.journal.broker-result', pushed);
        observer.register('balance.refresh', sold);
        return () => {
            active = false;
            recoverFromBroker.current = null;
            observer.unregister('premium.journal.broker-result', pushed);
            observer.unregister('balance.refresh', sold);
        };
    }, [loginid, profile]);
    useEffect(() => recoverFromBroker.current?.(merged), [merged, loginid]);
    const available = useMemo(() => merged.filter(t => t.mode === mode), [merged, mode]);
    const accounts = useMemo(() => [...new Set(available.map(t => t.account))], [available]);
    const accountTrades = useMemo(() => available.filter(t => (!account || t.account === account) &&
        (occurrenceVisible(t, t.purchasedAt, deletedDays) || Boolean(t.settledAt && occurrenceVisible(t, t.settledAt, deletedDays)))),
        [available, account, deletedDays]);
    const scoped = useMemo(() => accountTrades.filter(t => !hidden.has(tradeKey(t))), [accountTrades, hidden]);
    const manageRows = useMemo(() => managing ? accountTrades.filter(t => hidden.has(tradeKey(t)) === showHidden) : [],
        [managing, accountTrades, hidden, showHidden]);
    const selectedRows = useMemo(() => manageRows.filter(t => selection.has(tradeKey(t))), [manageRows, selection]);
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
                const revision = ++hideRevision.current;
                for (const t of changed) hiddenEdits.current.set(tradeKey(t), { hidden: action === 'hide', revision });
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
    const groups = useMemo(() => {
        const grouped = new Map<string, JournalTrade[]>();
        for (const trade of scoped) {
            const name = family(trade);
            const list = grouped.get(name);
            if (list) list.push(trade); else grouped.set(name, [trade]);
        }
        return grouped;
    }, [scoped]);
    const chronological = useMemo(() => daysWithActivity(!view || view === 'general' ? scoped : groups.get(view) ?? [], deletedDays),
        [view, scoped, groups, deletedDays]);
    const familyTotals = useMemo(() => view ? [] : [...groups].map(([name, rows]) =>
        ({ name, count: rows.length, totals: journalTotals(rows, undefined, deletedDays) })), [view, groups, deletedDays]);
    const latestDay = chronological[0]?.[0];
    const changeView = (value: string | null) => {
        setView(value); setPickedDay('');
        window.requestAnimationFrame(() => top.current?.focus());
    };
    useEffect(() => {
        if (!view || managing || !next || error || requesting || !historySentinel.current || !('IntersectionObserver' in window)) return;
        const sentinel = historySentinel.current;
        const observer = new IntersectionObserver(entries => {
            if (entries.some(entry => entry.isIntersecting)) {
                observer.disconnect();
                void load(next);
            }
        }, { rootMargin: '160px' });
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [view, managing, next, error, requesting, load]);

    useEffect(() => {
        if (!pickedDay || managing) { setDayFetch(null); return; }
        const day = pickedDay;
        const cachedAt = recentDays.current.get(day);
        if (cachedAt && Date.now() - cachedAt < 30_000) {
            setDayFetch({ day, busy: false, error: false });
            return;
        }
        const read = new AbortController();
        const bounds = dayBounds(day);
        setDayFetch({ day, busy: true, error: false });
        void (async () => {
            let cursor: Cursor | null = null;
            const cursors = new Set<string>();
            try {
                do {
                    const query: Record<string, string> = { ...bounds };
                    if (cursor) { query.before = cursor.at; query.before_id = cursor.id; }
                    const result = await premiumRequest<History>('/trading-journal', { query, signal: read.signal });
                    if (read.signal.aborted) return;
                    if (!result.ok || !Array.isArray(result.data?.trades)) throw new Error('Could not load journal day');
                    const page = result.data.trades;
                    // Keep verified details in the shared projection so the
                    // date report and contract summary count the same records.
                    setDetailRows(previous => mergeJournalTrades([...page, ...previous], []));
                    cursor = result.data.next;
                    if (cursor) {
                        if (cursors.has(cursor.id)) throw new Error('Journal cursor did not advance');
                        cursors.add(cursor.id);
                    } else {
                        recentDays.current.set(day, Date.now());
                        if (recentDays.current.size > 12) recentDays.current.delete(recentDays.current.keys().next().value ?? '');
                    }
                    setDayFetch({ day, busy: Boolean(cursor), error: false });
                } while (cursor && !read.signal.aborted);
            } catch {
                if (!read.signal.aborted) setDayFetch({ day, busy: false, error: true });
            }
        })();
        return () => read.abort();
    }, [pickedDay, managing, retryDay]);

    const refreshJournal = () => {
        recentDays.current.clear();
        setDetailRows([]);
        setRetryDay(n => n + 1);
        void load();
    };

    const deleteDay = async (day: string) => {
        if (saving || dayDeleting || !view) return;
        const rule: JournalDayDeletion = { ...dayBounds(day), mode, account, family: view === 'general' ? '' : view };
        const scope = [mode === 'real' ? 'Real' : 'Demo', account ? `account ending ${account.slice(-4)}` : 'all accounts',
            rule.family || 'all contract types'].join(' · ');
        if (!window.confirm(`Permanently delete ${labelDate(day)} from this journal?\n${scope}\n\nThis cannot be undone. Deriv trade history and other days are unchanged.`)) return;
        setDayDeleting(true); setManageError('');
        try {
            const response = await premiumRequest<{ deletedDay: JournalDayDeletion }>('/trading-journal', {
                method: 'POST', body: { action: 'delete_day', rule },
            });
            if (response.ok && response.data?.deletedDay) {
                const deleted = response.data.deletedDay;
                setDeletedDays(previous => [...previous, deleted]);
                setPickedDay('');
                window.requestAnimationFrame(() => top.current?.focus());
            } else setManageError('The day could not be deleted. No journal records were removed.');
        } catch { setManageError('The day could not be deleted. Refresh the journal before retrying.'); }
        finally { setDayDeleting(false); }
    };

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
                <button type='button' className='journal-link' disabled={requesting || saving || dayDeleting} onClick={refreshJournal}>Refresh journal</button>
                <button type='button' className='journal-link' disabled={saving} onClick={() => {
                    setManaging(v => !v); setSelection(new Set()); setShowHidden(false); setManageLimit(12);
                }}>{managing ? 'Back to journal' : 'Manage records'}</button>
            </div>
        </header>

        <div className='journal-modes' role='group' aria-label='Journal account type'>
            <button type='button' disabled={saving || dayDeleting} aria-pressed={mode === 'real'} onClick={() => changeMode('real')}>Real journal</button>
            <button type='button' disabled={saving || dayDeleting} aria-pressed={mode === 'demo'} onClick={() => changeMode('demo')}>Demo journal</button>
        </div>
        {accounts.length > 1 && <label className='journal-account'>Journal account
            <select disabled={saving || dayDeleting} value={account} onChange={e => { setAccount(e.target.value); setPickedDay(''); setSelection(new Set()); setManageLimit(12); }}>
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
                    {latestDay && <small>Latest: {labelDate(latestDay)}</small>}
                </span>
                <ChevronRight size={20} aria-hidden='true' />
            </button>
            <section aria-labelledby='journal-families' className='journal-family-section'>
                <h2 id='journal-families'>By contract type</h2>
                <p>Only contract types you’ve traded are shown.</p>
                <div className='journal-family-grid'>
                    {familyTotals.map(({ name, count, totals }) => {
                        return <button type='button' className='journal-card journal-family' key={name} onClick={() => changeView(name)}>
                            <span className='journal-icon'><ChartNoAxesCombined size={20} aria-hidden='true' /></span>
                            <span><strong>{name}</strong><small>{count} trades · {totals.wins} wins · {totals.losses} losses</small></span>
                            <span className='journal-family-pl'><Amounts values={totals.currencies} /></span>
                            <ChevronRight size={17} aria-hidden='true' />
                        </button>;
                    })}
                </div>
            </section>
        </> : <>
            <section aria-label='Days with activity' className='journal-days'>
                {chronological.map(([day, rows]) => {
                    const expanded = day === pickedDay;
                    const detail = expanded && dayFetch?.day === day ? dayFetch : null;
                    const allForDay = rows;
                    return <article className='journal-card journal-date-card' key={day}>
                        <button className='journal-day' type='button' id={`journal-date-label-${day}`}
                            aria-expanded={expanded} aria-controls={`journal-date-panel-${day}`} disabled={dayDeleting}
                            onClick={() => setPickedDay(expanded ? '' : day)}>
                            <CalendarDays size={18} aria-hidden='true' /><strong>{labelDate(day)}</strong>
                            <small>{allForDay.length} {allForDay.length === 1 ? 'contract' : 'contracts'}</small>
                            <ChevronRight size={17} className='journal-date-chevron' aria-hidden='true' />
                        </button>
                        <div id={`journal-date-panel-${day}`} className='journal-date-content' hidden={!expanded}
                            role='region' aria-labelledby={`journal-date-label-${day}`}>
                            {expanded && <>
                                <div className='journal-date-actions'>
                                    <button type='button' className='journal-link journal-delete-day' disabled={dayDeleting}
                                        onClick={() => { void deleteDay(day); }}>{dayDeleting ? 'Deleting day…' : 'Delete day'}</button>
                                </div>
                                {(!detail || detail.busy) && <p className='journal-notice' role='status'>Loading all records for this date…</p>}
                                {detail?.error && <div className='journal-notice'>
                                    <span role='status'>Some records for this date could not be loaded.</span>
                                    <button type='button' className='journal-link' onClick={() => setRetryDay(n => n + 1)}>Retry this date</button>
                                </div>}
                                <DayReport key={day} day={day} trades={allForDay} deletedDays={deletedDays} />
                            </>}
                        </div>
                    </article>;
                })}
                <div ref={historySentinel} aria-hidden='true' />
            </section>
        </>}
        {!managing && !requesting && !latestDay && <p className='journal-notice'>No {mode === 'real' ? 'Real' : 'Demo'} activity is available in the loaded history.</p>}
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

function DayReport({ day, trades, deletedDays }: { day: string; trades: JournalTrade[]; deletedDays: JournalDayDeletion[] }) {
    const totals = journalTotals(trades, day, deletedDays);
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
        {[...sessions].reverse().map(([key, rows]) => {
            const first = rows[0];
            const single = rows.length === 1 && !first.session;
            const summary = journalTotals(rows, day, deletedDays);
            return <details className='journal-card journal-session' key={key} open>
                <summary>
                    <NotebookTabs size={19} aria-hidden='true' />
                    <span><strong>{family(first)}{first.symbol ? ` · ${first.symbol}` : ''}</strong>
                        <small>{single ? 'Trade' : `${rows.length} trades · Session ${first.session?.slice(-6)}`}
                            {' · '}{first.workspace || first.source}{' · Account ending '}{first.account.slice(-4)}</small></span>
                    <span className='journal-session-pl'><Amounts values={summary.currencies} /></span>
                </summary>
                {rows.map(t => <TradeEvent key={tradeKey(t)} trade={t} day={day} deletedDays={deletedDays} />)}
            </details>;
        })}
    </section>;
}

function TradeEvent({ trade: t, day, deletedDays }: { trade: JournalTrade; day: string; deletedDays: JournalDayDeletion[] }) {
    const isDaySettled = t.settledAt && dateKey(t.settledAt) === day && occurrenceVisible(t, t.settledAt, deletedDays);
    const isDayPurchased = dateKey(t.purchasedAt) === day && occurrenceVisible(t, t.purchasedAt, deletedDays);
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

import '@/utils/premium/signal-controls.scss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, CalendarClock, Clock, RefreshCw, Star, X } from 'lucide-react';
import { localize as translate, useTranslations } from '@deriv-com/translations';
import './signals.scss';
import { useStore } from '@/hooks/useStore';
import { premiumRequest } from '@/utils/premium/api';
import { TSignal, TSignalDetail } from './types';
import { signalDirectionLabel, signalMoneyManagementLabel } from '@/utils/premium/signal-display';
import { findSignalContract } from '@/utils/premium/signal-contracts';

type TSignalPosition = {
    id: string;
    session_id: string;
    symbol: string;
    contract_type: string;
    stake: number;
    currency: string;
    status: string;
    expiry_time_utc: string | null;
};

type TTab = 'all' | 'live' | 'upcoming' | 'paused' | 'history' | 'mine';

const TABS: Array<{ key: TTab; label: string }> = [
    { key: 'all', label: 'All signals' },
    { key: 'live', label: 'Live' },
    { key: 'upcoming', label: 'Upcoming' },
    { key: 'paused', label: 'Paused' },
    { key: 'history', label: 'History' },
    { key: 'mine', label: 'My Followed' },
];

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
    live: { label: 'Live', className: 'signals-badge--live' },
    scheduled: { label: 'Upcoming', className: 'signals-badge--upcoming' },
    paused: { label: 'Paused', className: 'signals-badge--paused' },
    expired_pending_settlement: { label: 'Expired', className: 'signals-badge--expired' },
    archived: { label: 'Archived', className: 'signals-badge--expired' },
    revoked: { label: 'Revoked', className: 'signals-badge--revoked' },
};

const fmtLocal = (iso: string | null | undefined) => {
    if (!iso) return '—';
    const date = new Date(iso);
    return `${date.toLocaleString()} (${Intl.DateTimeFormat().resolvedOptions().timeZone}) · ${iso.slice(0, 16).replace('T', ' ')} UTC`;
};

const fmtDuration = (value: number, unit: string) => {
    const names: Record<string, string> = { s: 'seconds', m: 'minutes', h: 'hours', d: 'days' };
    return `${value} ${names[unit] || unit}`;
};

/** Member Live Signals — advisory feed. Following never places an order. */
const SignalsPage = () => {
    const { localize } = useTranslations();
    const navigate = useNavigate();
    const { client } = useStore();
    const openWorkspace = (tab: 'range_trader' | 'trading_journal', params = new URLSearchParams()) => {
        const account = client.is_virtual ? 'demo' : client.getCurrency() ||
            new URLSearchParams(window.location.search).get('account');
        if (account) params.set('account', account);
        navigate({ pathname: '/home', search: params.toString(), hash: `#${tab}` });
    };
    const loadIntoRangeTrader = (signalId: string) => openWorkspace('range_trader', new URLSearchParams({ signal: signalId }));
    const [tab, setTab] = useState<TTab>('all');
    const [signals, setSignals] = useState<TSignal[]>([]);
    const [loading, setLoading] = useState(true);
    const [nextTransition, setNextTransition] = useState<number | null>(null);
    const [nextPage, setNextPage] = useState<number | null>(null);
    const requestId = useRef(0);
    const loadedPage = useRef(1);
    const [error, setError] = useState('');
    const [detail, setDetail] = useState<TSignalDetail | null>(null);
    const detailsPanel = useRef<HTMLElement | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [positions, setPositions] = useState<TSignalPosition[] | null>(null);
    const [positionsLoading, setPositionsLoading] = useState(false);
    const [positionsError, setPositionsError] = useState('');

    const loadPositions = async () => {
        if (positionsLoading) return;
        setPositionsLoading(true);
        setPositionsError('');
        const response = await premiumRequest<{ positions: TSignalPosition[] }>('/signals', { query: { tab: 'active-trades' } });
        if (response.ok) setPositions(response.data?.positions ?? []);
        else setPositionsError(response.error || localize('Could not load active signal trades.'));
        setPositionsLoading(false);
    };


    const load = useCallback(
        async (which: TTab, page = 1, quiet = false) => {
            const currentRequest = ++requestId.current;
            if (!quiet) setLoading(true);
            setError('');
            if (page === 1 && !quiet) {
                loadedPage.current = 1;
                setSignals([]);
                setNextPage(null);
            }
            const response = await premiumRequest<{ signals: TSignal[]; next_page?: number | null; server_time?: string; next_transition_at?: string | null }>('/signals', {
                query: { tab: which, page: String(page) },
            });
            if (requestId.current !== currentRequest) return;
            if (!response.ok) {
                setError(response.error || translate('Failed to load signals.'));
            } else {
                const results = response.data?.signals || [];
                const keepLoadedPages = which === 'all' && page === 1 && quiet && loadedPage.current > 1;
                setSignals(previous => {
                    if (keepLoadedPages) {
                        const pageIds = new Set(results.map(signal => signal.id));
                        return [...results, ...previous.filter(signal => !pageIds.has(signal.id))];
                    }
                    if (page === 1) return results;
                    const existingIds = new Set(previous.map(signal => signal.id));
                    return [...previous, ...results.filter(signal => !existingIds.has(signal.id))];
                });
                if (!keepLoadedPages) {
                    loadedPage.current = page;
                    setNextPage(response.data?.next_page ?? null);
                }
                const transition = response.data?.next_transition_at;
                const serverTime = response.data?.server_time;
                const next = transition && serverTime ? Date.now() + Date.parse(transition) - Date.parse(serverTime) : null;
                setNextTransition(previous => page > 1 && previous !== null && next !== null
                    ? Math.min(previous, next) : page > 1 ? previous ?? next : next);
            }
            setLoading(false);
        },
        []
    );

    useEffect(() => {
        setNextTransition(null);
        void load(tab);
        return () => { requestId.current += 1; };
    }, [tab, load]);

    useEffect(() => {
        if (loading || nextTransition === null || tab === 'history' || !Number.isFinite(nextTransition)) return;
        const timeout = window.setTimeout(() => void load(tab, 1, true),
            Math.min(Math.max(250, nextTransition - Date.now() + 100), 2_147_483_647));
        return () => window.clearTimeout(timeout);
    }, [loading, nextTransition, tab, load]);

    useEffect(() => {
        if (detail) detailsPanel.current?.scrollIntoView?.({ block: 'nearest' });
    }, [detail]);

    const openDetail = async (id: string) => {
        setError('');
        setBusyId(id);
        const response = await premiumRequest<TSignalDetail>('/signals', { query: { id } });
        if (response.ok && response.data?.signal) {
            setDetail(response.data);
        } else {
            setError(response.error || localize('Could not load signal details.'));
        }
        setBusyId(null);
    };

    const toggleFollow = async (signal: TSignal) => {
        setBusyId(signal.id);
        await premiumRequest('/signals', {
            method: 'POST',
            body: { signal_id: signal.id, action: signal.following ? 'unfollow' : 'follow' },
        });
        await load(tab);
        setBusyId(null);
    };

    const activeServerStatus = useMemo(() => detail?.signal?.status, [detail]);

    return (
        <div className='signals-page premium-signal-controls'>
            <header className='signals-page__header'>
                <div>
                    <h2>{localize('Live Signals')}</h2>
                    <p className='signals-page__hint'>
                        {localize(
                            'Follow adds a signal to your watchlist. Load into Premium Range Trader to review and edit the trade settings.'
                        )}
                    </p>
                </div>
                <button className='signals-btn signals-btn--ghost' onClick={() => load(tab)} disabled={loading}>
                    <RefreshCw size={14} /> {localize('Refresh')}
                </button>
            </header>

            <nav className='signals-tabs' aria-label={localize('Signal status tabs')}>
                {TABS.map(item => (
                    <button
                        key={item.key}
                        className={`signals-tab ${tab === item.key ? 'is-active' : ''}`}
                        onClick={() => setTab(item.key)}
                        aria-current={tab === item.key ? 'true' : undefined}
                    >
                        {localize(item.label)}
                    </button>
                ))}
            </nav>

            {error && <div className='signals-alert signals-alert--error'>{error}</div>}

            <section className='signals-inline-panel' aria-labelledby='active-signal-trades'>
                <div className='signals-inline-panel__head'>
                    <h3 id='active-signal-trades'>{localize('Active signal trades')}</h3>
                    <button className='signals-btn signals-btn--ghost' type='button' disabled={positionsLoading} onClick={() => void loadPositions()}>
                        {localize(positionsLoading ? 'Loading…' : positions === null ? 'View trades' : 'Refresh trades')}
                    </button>
                </div>
                {positionsError && <p role='alert'>{positionsError}</p>}
                {positions?.length === 0 && <p className='signals-page__hint'>{localize('No active signal trades.')}</p>}
                {positions && positions.length > 0 && (
                    <ul className='signals-facts'>
                        {positions.map(position => (
                            <li key={position.id}>
                                <strong>{position.symbol}</strong> · {position.contract_type} · {position.stake} {position.currency}
                                {' · '}{localize(position.status === 'open' ? 'Open' : 'Awaiting verification')}
                                {position.expiry_time_utc && ` · ${fmtLocal(position.expiry_time_utc)}`}
                                {' '}
                                <button className='signals-btn signals-btn--ghost' type='button'
                                    onClick={() => openWorkspace('range_trader', new URLSearchParams({
                                        range_session: position.session_id, range_contract: position.id,
                                    }))}>
                                    {localize('Manage trade')}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                <div className='signals-card__actions'>
                    <button className='signals-btn signals-btn--ghost' type='button' onClick={() => openWorkspace('range_trader')}>
                        {localize('Manage in Range Trader')}
                    </button>
                    <button className='signals-btn signals-btn--ghost' type='button' onClick={() => openWorkspace('trading_journal')}>
                        {localize('Trading Journal')}
                    </button>
                </div>
            </section>

            {loading && <p className='signals-page__hint' role='status'>{localize('Loading signals…')}</p>}

            {!loading && signals.length === 0 && !error && (
                <div className='signals-empty'>
                    <CalendarClock size={28} aria-hidden />
                    <p>
                        {tab === 'mine'
                            ? localize('You are not following any signals yet. Follow one from the Live tab to see it here.')
                            : localize('No signals in this status right now. Check back soon or contact the administrator.')}
                    </p>
                </div>
            )}

            <div className='signals-grid'>
                {signals.map(signal => {
                    const badge = STATUS_BADGE[signal.status] || { label: signal.status, className: '' };
                    return (
                        <article key={signal.id} className='signals-card'>
                            <div className='signals-card__top'>
                                <span className={`signals-badge ${badge.className}`}>{badge.label}</span>
                                {signal.following && (
                                    <span className='signals-following'>
                                        <Star size={12} aria-hidden /> {localize('Following')}
                                    </span>
                                )}
                            </div>
                            <h3>{signal.title}</h3>
                            {signal.rationale && <p className='signals-card__rationale'>{signal.rationale}</p>}
                            <p className='signals-card__market'>
                                <strong>{signal.symbol_label || signal.symbol}</strong> · {findSignalContract(signal.contract_category)?.label ?? signal.contract_category.replace(/_/g, ' ')}
                            </p>
                            <div className='signals-card__facts'>
                                {signalDirectionLabel(signal.contract_category, signal.direction) && <span className={`signals-direction ${signal.direction === 'call' || signal.direction === 'over' ? 'is-up' : ''}`}>
                                    {signal.direction === 'call' || signal.direction === 'over' ? (
                                        <ArrowUpRight size={14} aria-hidden />
                                    ) : (
                                        <ArrowDownRight size={14} aria-hidden />
                                    )}
                                    {signalDirectionLabel(signal.contract_category, signal.direction)}
                                </span>}
                                <span>
                                    <Clock size={12} aria-hidden /> {localize('Contract')} {fmtDuration(signal.duration.value, signal.duration.unit)}
                                </span>
                                <span>
                                    <CalendarClock size={12} aria-hidden /> {localize('Scheduled time')} {fmtLocal(signal.schedule.entry_window_start)}
                                </span>
                                <span>
                                    {localize('Signal expires')} {fmtLocal(signal.schedule.expires_at)}
                                </span>
                            </div>
                            {signal.schedule.published_at && (
                                <p>{localize('Published')} {fmtLocal(signal.schedule.published_at)}</p>
                            )}
                            <p>{localize('Suggested entry')}{' '}
                                {localize('Candle opening')} ({fmtDuration(signal.duration.value, signal.duration.unit)})
                                {signal.schedule.preferred_entry_at && ` · ${fmtLocal(signal.schedule.preferred_entry_at)}`}
                            </p>
                            {signal.barrier && (
                                <p>{signal.barrier2 ? localize('Upper / lower barriers') : localize('Barrier')}{' '}
                                    {signal.barrier}{signal.barrier2 && ` / ${signal.barrier2}`}
                                </p>
                            )}
                            <div className='signals-card__actions'>
                                {['live', 'scheduled'].includes(signal.status) && findSignalContract(signal.contract_category) && (
                                    <button className='signals-btn signals-btn--primary signals-card__open' type='button'
                                        onClick={() => loadIntoRangeTrader(signal.id)}>
                                        {localize('Load into Premium Range Trader')}
                                    </button>
                                )}
                                <button
                                    className={`signals-btn ${signal.following ? 'signals-btn--ghost' : 'signals-btn--primary'}`}
                                    disabled={busyId === signal.id}
                                    onClick={() => toggleFollow(signal)}
                                >
                                    <Star size={14} aria-hidden />
                                    {signal.following ? localize('Unfollow') : localize('Follow')}
                                </button>
                                <button className='signals-btn signals-btn--ghost' disabled={busyId === signal.id} onClick={() => openDetail(signal.id)}>
                                    {localize('Details')}
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>

            {nextPage !== null && (
                <button className='signals-btn signals-btn--ghost' disabled={loading} onClick={() => void load(tab, nextPage)}>
                    {localize('Load more signals')}
                </button>
            )}


            {detail && (
                <section ref={detailsPanel} className='signals-inline-panel' aria-label={localize('Signal details')}>
                    <div className='signals-inline-panel__content'>
                        <div className='signals-inline-panel__head'>
                            <h3>{detail.signal.title}</h3>
                            <button className='signals-btn signals-btn--ghost' onClick={() => setDetail(null)} aria-label={localize('Close')}>
                                <X size={16} />
                            </button>
                        </div>
                        <p className='signals-page__hint'>
                            {activeServerStatus && `${localize('Status')}: ${STATUS_BADGE[activeServerStatus]?.label || activeServerStatus}`} ·{' '}
                            {localize(`Revision ${detail.signal.revision}`)}
                        </p>
                        {['live', 'scheduled'].includes(detail.signal.status) && findSignalContract(detail.signal.contract_category) && (
                            <button className='signals-btn signals-btn--primary' type='button'
                                onClick={() => loadIntoRangeTrader(detail.signal.id)}>
                                {localize('Load into Premium Range Trader')}
                            </button>
                        )}
                        {detail.signal.rationale && <p className='signals-card__rationale'>{detail.signal.rationale}</p>}
                        <section>
                            <h4>{localize('Schedule (your local time, with UTC reference)')}</h4>
                            <ul className='signals-facts'>
                                {detail.signal.schedule.published_at && (
                                    <li>{localize('Published')} {fmtLocal(detail.signal.schedule.published_at)}</li>
                                )}
                                <li>{localize('Entry window')}: {fmtLocal(detail.signal.schedule.entry_window_start)} → {fmtLocal(detail.signal.schedule.entry_window_end)}</li>
                                {detail.signal.schedule.preferred_entry_at && (
                                    <li>{localize('Suggested candle opening')} {fmtLocal(detail.signal.schedule.preferred_entry_at)}</li>
                                )}
                                <li>{localize('New entries stop (signal expiry)')}: {fmtLocal(detail.signal.schedule.expires_at)}</li>
                                <li>{localize('Each recommended contract')}: {fmtDuration(detail.signal.duration.value, detail.signal.duration.unit)} — {localize('exit is contract settlement; early selling only if Deriv supports it and you explicitly sell')}</li>
                            </ul>
                        </section>
                        <section>
                            <h4>{localize('Risk & money-management guidance')}</h4>
                            <ul className='signals-facts'>
                                {detail.signal.risk_guidance.suggested_max_attempts !== null && (
                                    <li>{localize('Suggested maximum attempts')} {detail.signal.risk_guidance.suggested_max_attempts}</li>
                                )}
                                {detail.signal.risk_guidance.progression_type !== 'none' && (
                                    <li>{localize('Suggested money management')} {localize(signalMoneyManagementLabel(detail.signal.risk_guidance.progression_type))}</li>
                                )}
                                <li>{localize('Suggested maximum recovery attempts')} {detail.signal.risk_guidance.max_recovery_attempts}</li>
                                <li className='signals-warning'>{localize('Guidance is optional. You choose which settings to use when taking a signal.')}</li>
                            </ul>
                        </section>
                        <section>
                            <h4>{localize('Revision timeline')}</h4>
                            <ul className='signals-facts'>
                                {detail.revisions.map(rev => (
                                    <li key={rev.revision}>
                                        {localize(`Revision ${rev.revision}`)} — {rev.reason || localize('edit')} · {fmtLocal(rev.at)}
                                    </li>
                                ))}
                            </ul>
                        </section>
                        <section>
                            <h4>{localize('Outcome evidence')}</h4>
                            {detail.attempts.length === 0 && <p className='signals-page__hint'>{localize('No recorded outcomes yet.')}</p>}
                            <ul className='signals-facts'>
                                {detail.attempts.map(attempt => (
                                    <li key={`${attempt.kind}-${attempt.attempt_no}`}>
                                        {attempt.kind === 'reference'
                                            ? localize(`Publisher reference attempt ${attempt.attempt_no}: ${attempt.status} (editorial record — not a member trade)`)
                                            : localize(`Your verified attempt ${attempt.attempt_no}: ${attempt.status}`)}
                                        {attempt.settled_at ? ` · ${fmtLocal(attempt.settled_at)}` : ''}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    </div>
                </section>
            )}
        </div>
    );
};

export default SignalsPage;

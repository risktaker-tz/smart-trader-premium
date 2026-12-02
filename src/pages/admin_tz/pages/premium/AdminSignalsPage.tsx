import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Radio } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';
import './signals-admin.scss';
import { TAdminSignal } from './types';

const SYMBOL_PRESETS = [
    { value: 'R_10', label: 'Volatility 10 Index' },
    { value: 'R_25', label: 'Volatility 25 Index' },
    { value: 'R_50', label: 'Volatility 50 Index' },
    { value: 'R_75', label: 'Volatility 75 Index' },
    { value: 'R_100', label: 'Volatility 100 Index' },
    { value: '1HZ10V', label: 'Volatility 10 (1s) Index' },
    { value: '1HZ100V', label: 'Volatility 100 (1s) Index' },
    { value: 'BOOM500', label: 'Boom 500 Index' },
    { value: 'CRASH500', label: 'Crash 500 Index' },
];

const DURATION_PRESETS = [
    ...[5, 10, 15, 20, 30, 45].map(value => ({ value, unit: 'm', label: `${value} min` })),
    ...Array.from({ length: 24 }, (_, index) => ({
        value: index + 1,
        unit: 'h',
        label: `${index + 1} h`,
    })),
    ...[1, 2, 3, 7, 14, 30].map(value => ({ value, unit: 'd', label: `${value} d` })),
];

const getDurationPreset = (value: number, unit: string) =>
    DURATION_PRESETS.find(preset => preset.value === value && preset.unit === unit);

const formatDurationPreset = ({ value, unit }: { value: number; unit: string }) => `${value}${unit}`;

const CUSTOM_DURATION_MINIMUM: Record<string, number> = { s: 300, m: 5, h: 1, d: 1 };

const emptyDraft = {
    id: '',
    version: 0,
    title: '',
    market_rationale: '',
    category: 'short_term',
    symbol: 'R_100',
    symbol_label: 'Volatility 100 Index',
    contract_category: 'rise_fall',
    direction: 'call',
    barrier: '',
    duration_value: 5,
    duration_unit: 'm',
    publish_at: '',
    entry_window_start: '',
    entry_window_end: '',
    preferred_entry_at: '',
    signal_expires_at: '',
    suggested_stake: '',
    max_recommended_stake: '',
    max_recovery_attempts: 0,
    progression_type: 'none',
    stop_on_first_win: true,
    reason: '',
};

const STATUS_LABEL: Record<string, string> = {
    draft: 'Draft',
    scheduled: 'Scheduled',
    live: 'Live',
    paused: 'Paused',
    revoked: 'Revoked',
    expired_pending_settlement: 'Expired',
    archived: 'Archived',
    soft_deleted: 'Deleted',
};

const toLocalInput = (iso: string) => {
    if (!iso) return '';
    const date = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : '');

const KPI_KEYS = ['draft', 'scheduled', 'live', 'paused', 'revoked', 'expired_pending_settlement', 'archived'] as const;

const AdminSignalsPage = () => {
    const { localize } = useTranslations();
    const [signals, setSignals] = useState<TAdminSignal[]>([]);
    const [nextPage, setNextPage] = useState<number | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [busy, setBusy] = useState(false);
    const [showComposer, setShowComposer] = useState(false);
    const [draft, setDraft] = useState(emptyDraft);
    const [customDuration, setCustomDuration] = useState(false);

    const load = useCallback(async (page = 1) => {
        setLoading(true);
        setError('');
        const response = await premiumAdminAction<{ signals: TAdminSignal[]; next_page: number | null }>('signal_list', { page });
        if (!response.ok) {
            setError(response.error || localize('Failed to load signals.'));
        } else {
            const incoming = response.data?.signals || [];
            setSignals(current => page === 1
                ? incoming
                : [...current, ...incoming.filter(signal => !current.some(existing => existing.id === signal.id))]);
            setNextPage(response.data?.next_page ?? null);
        }
        setLoading(false);
    }, [localize]);

    useEffect(() => {
        load();
    }, [load]);

    const act = async (action: string, args: Record<string, unknown>, successMessage: string) => {
        setBusy(true);
        setError('');
        setNotice('');
        const response = await premiumAdminAction(action, args);
        if (!response.ok) {
            setError(response.error || localize('Action failed.'));
        } else {
            setNotice(successMessage);
            if (action !== 'signal_preview') {
                setCustomDuration(false);
                setDraft(emptyDraft);
                setShowComposer(false);
            }
            await load();
        }
        setBusy(false);
        return response.ok;
    };

    const editSignal = (signal: TAdminSignal) => {
        setCustomDuration(!getDurationPreset(signal.duration_value, signal.duration_unit));
        setDraft({
            id: signal.id,
            version: signal.version,
            title: signal.title,
            market_rationale: signal.market_rationale || '',
            category: signal.category,
            symbol: signal.symbol,
            symbol_label: signal.symbol_label || '',
            contract_category: signal.contract_category,
            direction: signal.direction,
            barrier: signal.barrier || '',
            duration_value: signal.duration_value,
            duration_unit: signal.duration_unit,
            publish_at: toLocalInput(signal.publish_at || ''),
            entry_window_start: toLocalInput(signal.entry_window_start),
            entry_window_end: toLocalInput(signal.entry_window_end),
            preferred_entry_at: toLocalInput(signal.preferred_entry_at || ''),
            signal_expires_at: toLocalInput(signal.signal_expires_at),
            suggested_stake: signal.suggested_stake == null ? '' : String(signal.suggested_stake),
            max_recommended_stake: signal.max_recommended_stake == null ? '' : String(signal.max_recommended_stake),
            max_recovery_attempts: signal.max_recovery_attempts,
            progression_type: signal.progression_type,
            stop_on_first_win: signal.stop_on_first_win,
            reason: '',
        });
        setShowComposer(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const saveDraft = () => {
        const payload = {
            ...draft,
            publish_at: fromLocalInput(draft.publish_at),
            entry_window_start: fromLocalInput(draft.entry_window_start),
            entry_window_end: fromLocalInput(draft.entry_window_end),
            preferred_entry_at: fromLocalInput(draft.preferred_entry_at),
            signal_expires_at: fromLocalInput(draft.signal_expires_at),
            reason: draft.reason || (draft.id ? 'edited' : 'created'),
        };
        return act(
            draft.id ? 'signal_update' : 'signal_create',
            payload,
            draft.id
                ? localize('Signal saved as a new revision — members see the update on next fetch.')
                : localize('Signal created as a draft. Publish when ready.')
        );
    };

    const preview = async () => {
        setBusy(true);
        setError('');
        setNotice('');
        const payload = {
            ...draft,
            publish_at: fromLocalInput(draft.publish_at),
            entry_window_start: fromLocalInput(draft.entry_window_start),
            entry_window_end: fromLocalInput(draft.entry_window_end),
            preferred_entry_at: fromLocalInput(draft.preferred_entry_at),
            signal_expires_at: fromLocalInput(draft.signal_expires_at),
        };
        const response = await premiumAdminAction<{ valid: boolean; errors: string[] }>('signal_preview', payload);
        if (!response.ok) setError(response.error || 'Preview failed');
        else if (response.data?.valid) setNotice(localize('Preview: all fields valid. Members will see exactly these values (times shown in their own timezone with UTC reference).'));
        else setError(localize('Preview found problems:') + ' ' + (response.data?.errors || []).join('; '));
        setBusy(false);
    };

    const { kpis, orderedSignals } = useMemo(() => {
        const counts = new Map<string, number>();
        const current: TAdminSignal[] = [];
        const history: TAdminSignal[] = [];
        for (const signal of signals) {
            const status = signal.effective_status;
            counts.set(status, (counts.get(status) ?? 0) + 1);
            if (['revoked', 'expired_pending_settlement', 'archived'].includes(status)) history.push(signal);
            else current.push(signal);
        }
        return {
            kpis: KPI_KEYS.map(key => ({ key, label: STATUS_LABEL[key], value: counts.get(key) ?? 0 })),
            orderedSignals: [...current, ...history],
        };
    }, [signals]);

    return (
        <div className='premium-page'>
            <div className='premium-page__header'>
                <div>
                    <h2>
                        <Radio size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} aria-hidden />
                        {localize('Live Signals')}
                    </h2>
                    <p className='premium-page__hint'>
                        {localize(
                            'Publish time-bounded trade ideas to approved members. Signals are advisory: following never places an order, and every member action is re-checked against the server clock and membership status.'
                        )}
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                    <button className='premium-btn premium-btn--primary' onClick={() => { setCustomDuration(false); setDraft(emptyDraft); setShowComposer(!showComposer); }}>
                        <Plus size={14} /> {localize('Create signal')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => act('signal_reconcile', {}, localize('Reconcile complete — expired signals materialized by server clock.'))}>
                        <RefreshCw size={14} /> {localize('Reconcile expiry')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' onClick={() => void load()} disabled={busy}>
                        {localize('Refresh')}
                    </button>
                </div>
            </div>

            {notice && <div className='premium-alert premium-alert--info'>{notice}</div>}
            {error && <div className='premium-alert premium-alert--error'>{error}</div>}

            <p className='premium-page__hint'>{localize('Status counts for loaded signals')}</p>
            <div className='signals-admin-kpis'>
                {kpis.map(kpi => (
                    <div key={kpi.key} className='signals-admin-kpi'>
                        <strong>{kpi.value}</strong>
                        <span>{kpi.label}</span>
                    </div>
                ))}
            </div>

            {showComposer && (
                <div className='premium-card' style={{ marginBottom: 16 }}>
                    <h3>{draft.id ? localize('Edit signal (creates a new revision)') : localize('New signal')}</h3>
                    <label className='premium-field'>
                        <span>{localize('Title')}</span>
                        <input value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder='Rise bias on Volatility 100 (1s)' />
                    </label>
                    <label className='premium-field'>
                        <span>{localize('Signal description')}</span>
                        <textarea rows={3} maxLength={1000} value={draft.market_rationale} onChange={e => setDraft({ ...draft, market_rationale: e.target.value })} />
                    </label>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Market')}</span>
                            <select value={draft.symbol} onChange={e => setDraft({ ...draft, symbol: e.target.value, symbol_label: SYMBOL_PRESETS.find(s => s.value === e.target.value)?.label || '' })}>
                                {SYMBOL_PRESETS.map(preset => (
                                    <option key={preset.value} value={preset.value}>{preset.label}</option>
                                ))}
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Contract type')}</span>
                            <select value={draft.contract_category} onChange={e => setDraft({ ...draft, contract_category: e.target.value, direction: 'call' })}>
                                {!['rise_fall', 'higher_lower'].includes(draft.contract_category) && (
                                    <option value={draft.contract_category} disabled>{draft.contract_category.replace(/_/g, ' ')}</option>
                                )}
                                <option value='rise_fall'>Rise/Fall</option>
                                <option value='higher_lower'>Higher/Lower</option>
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Direction')}</span>
                            <select value={draft.direction} onChange={e => setDraft({ ...draft, direction: e.target.value })}>
                                {['call', 'put'].map(dir => (
                                    <option key={dir} value={dir}>{dir}</option>
                                ))}
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Barrier / prediction (digits or offset, if applicable)')}</span>
                            <input value={draft.barrier} onChange={e => setDraft({ ...draft, barrier: e.target.value })} placeholder='e.g. 5 or +0.5' />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Purchase duration')}</span>
                            <select
                                value={customDuration ? 'custom' : formatDurationPreset({
                                    value: draft.duration_value,
                                    unit: draft.duration_unit,
                                })}
                                onChange={event => {
                                    const selection = event.target.value;
                                    setCustomDuration(selection === 'custom');
                                    const preset = DURATION_PRESETS.find(item => formatDurationPreset(item) === selection);
                                    if (preset) setDraft(current => ({
                                        ...current,
                                        duration_value: preset.value,
                                        duration_unit: preset.unit,
                                    }));
                                }}
                            >
                                {DURATION_PRESETS.map(preset => (
                                    <option key={formatDurationPreset(preset)} value={formatDurationPreset(preset)}>
                                        {preset.label}
                                    </option>
                                ))}
                                <option value='custom'>{localize('Custom duration')}</option>
                            </select>
                        </label>
                        {customDuration && (
                            <>
                                <label className='premium-field'>
                                    <span>{localize('Duration value')}</span>
                                    <input
                                        type='number'
                                        min={CUSTOM_DURATION_MINIMUM[draft.duration_unit] ?? 1}
                                        value={draft.duration_value}
                                        step={1}
                                        onChange={event => setDraft(current => ({
                                            ...current,
                                            duration_value: Number(event.target.value),
                                        }))}
                                    />
                                </label>
                                <label className='premium-field'>
                                    <span>{localize('Duration unit')}</span>
                                    <select
                                        value={draft.duration_unit}
                                        onChange={event => {
                                            const unit = event.target.value;
                                            setDraft(current => ({
                                                ...current,
                                                duration_unit: unit,
                                                duration_value: Math.max(current.duration_value, CUSTOM_DURATION_MINIMUM[unit]),
                                            }));
                                        }}
                                    >
                                        {!Object.prototype.hasOwnProperty.call(CUSTOM_DURATION_MINIMUM, draft.duration_unit) && (
                                            <option value={draft.duration_unit} disabled>{localize('Select a supported unit')}</option>
                                        )}
                                        <option value='s'>{localize('Seconds')}</option>
                                        <option value='m'>{localize('Minutes')}</option>
                                        <option value='h'>{localize('Hours')}</option>
                                        <option value='d'>{localize('Days')}</option>
                                    </select>
                                </label>
                            </>
                        )}
                        <label className='premium-field'>
                            <span>{localize('Category')}</span>
                            <select value={draft.category} onChange={e => setDraft({ ...draft, category: e.target.value })}>
                                <option value='short_term'>Short-term</option>
                                <option value='long_term'>Long-term</option>
                            </select>
                        </label>
                    </div>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Publish at (blank = publish manually later; your local time, stored as UTC)')}</span>
                            <input type='datetime-local' value={draft.publish_at} onChange={e => setDraft({ ...draft, publish_at: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Entry window start')}</span>
                            <input type='datetime-local' value={draft.entry_window_start} onChange={e => setDraft({ ...draft, entry_window_start: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Entry window end')}</span>
                            <input type='datetime-local' value={draft.entry_window_end} onChange={e => setDraft({ ...draft, entry_window_end: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Preferred entry (optional, inside the window)')}</span>
                            <input type='datetime-local' value={draft.preferred_entry_at} onChange={e => setDraft({ ...draft, preferred_entry_at: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Signal expires at (new entries stop; contracts still settle)')}</span>
                            <input type='datetime-local' value={draft.signal_expires_at} onChange={e => setDraft({ ...draft, signal_expires_at: e.target.value })} />
                        </label>
                    </div>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Suggested stake (guidance only)')}</span>
                            <input type='number' min={0} value={draft.suggested_stake} onChange={e => setDraft({ ...draft, suggested_stake: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Maximum recommended stake')}</span>
                            <input type='number' min={0} value={draft.max_recommended_stake} onChange={e => setDraft({ ...draft, max_recommended_stake: e.target.value })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Max recovery attempts (0 = none)')}</span>
                            <input type='number' min={0} max={20} value={draft.max_recovery_attempts} onChange={e => setDraft({ ...draft, max_recovery_attempts: Number(e.target.value) })} />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Suggested progression')}</span>
                            <select value={draft.progression_type} onChange={e => setDraft({ ...draft, progression_type: e.target.value })}>
                                <option value='none'>None</option>
                                <option value='martingale'>Martingale (capped)</option>
                            </select>
                        </label>
                    </div>
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.84rem' }}>
                        <input type='checkbox' checked={draft.stop_on_first_win} onChange={e => setDraft({ ...draft, stop_on_first_win: e.target.checked })} />
                        {localize('Stop recovery on first win')}
                    </label>
                    <label className='premium-field' style={{ marginTop: 8 }}>
                        <span>{localize('Change reason (audit trail)')}</span>
                        <input value={draft.reason} onChange={e => setDraft({ ...draft, reason: e.target.value })} />
                    </label>
                    <div className='premium-card__actions'>
                        <button className='premium-btn premium-btn--primary' disabled={busy} onClick={saveDraft}>
                            {draft.id ? localize('Save revision') : localize('Create draft')}
                        </button>
                        <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={preview}>
                            {localize('Validate / preview')}
                        </button>
                        <button className='premium-btn premium-btn--ghost' onClick={() => { setCustomDuration(false); setDraft(emptyDraft); setShowComposer(false); }}>
                            {localize('Cancel')}
                        </button>
                    </div>
                </div>
            )}

            <div className='premium-table-wrap'>
                <table className='premium-table'>
                    <thead>
                        <tr>
                            <th>{localize('Signal')}</th>
                            <th>{localize('Contract')}</th>
                            <th>{localize('Status')}</th>
                            <th>{localize('Window → expiry (UTC)')}</th>
                            <th>{localize('Rev')}</th>
                            <th>{localize('Actions')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && <tr><td colSpan={6}>{localize('Loading…')}</td></tr>}
                        {!loading && signals.length === 0 && (
                            <tr><td colSpan={6}>{localize('No signals yet — create the first one.')}</td></tr>
                        )}
                        {!loading &&
                            orderedSignals.map(signal => (
                                <tr key={signal.id}>
                                    <td>
                                        <strong>{signal.title}</strong>
                                        <div className='premium-page__hint'>{signal.symbol_label || signal.symbol}</div>
                                    </td>
                                    <td>
                                        {signal.direction} · {signal.duration_value}{signal.duration_unit} · {signal.contract_category.replace(/_/g, ' ')}
                                    </td>
                                    <td>
                                        <span className='premium-chip premium-chip--active'>{STATUS_LABEL[signal.effective_status] || signal.effective_status}</span>
                                    </td>
                                    <td className='premium-page__hint'>
                                        {(signal.entry_window_start || '').slice(0, 16).replace('T', ' ')} → {(signal.signal_expires_at || '').slice(0, 16).replace('T', ' ')}
                                    </td>
                                    <td>{signal.current_revision}</td>
                                    <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                        {['draft', 'paused', 'scheduled'].includes(signal.effective_status) && (
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => act('signal_publish', { id: signal.id }, localize('Published — members see it immediately on next fetch.'))}>
                                                {localize('Publish now')}
                                            </button>
                                        )}
                                        {signal.effective_status === 'live' && (
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => act('signal_pause', { id: signal.id }, localize('Paused — removed from the actionable feed.'))}>
                                                {localize('Pause')}
                                            </button>
                                        )}
                                        {signal.effective_status === 'paused' && (
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => act('signal_resume', { id: signal.id }, localize('Resumed.'))}>
                                                {localize('Resume')}
                                            </button>
                                        )}
                                        {!['revoked', 'archived'].includes(signal.effective_status) && (
                                            <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => { if (window.confirm(localize('Revoke this signal? Pending signal-linked actions stop immediately; history is preserved.'))) act('signal_revoke', { id: signal.id, reason: 'revoked via console' }, localize('Revoked.')); }}>
                                                {localize('Revoke')}
                                            </button>
                                        )}
                                        <button className='premium-btn premium-btn--ghost' disabled={busy || ['revoked', 'archived'].includes(signal.effective_status)} onClick={() => editSignal(signal)}>
                                            {localize('Edit')}
                                        </button>
                                        <button
                                            className='premium-btn premium-btn--ghost'
                                            disabled={busy}
                                            onClick={() => {
                                                const expired = signal.status !== 'draft' && Date.parse(signal.signal_expires_at) <= Date.now();
                                                const message = expired
                                                    ? 'Permanently delete this expired signal and its signal history for everyone?'
                                                    : 'Soft-delete this signal? History and performance evidence are preserved.';
                                                if (!window.confirm(localize(message))) return;
                                                void act(
                                                    expired ? 'signal_purge_expired' : 'signal_delete',
                                                    { id: signal.id },
                                                    localize(expired ? 'Signal permanently deleted.' : 'Signal deleted.')
                                                );
                                            }}
                                        >
                                            {localize('Delete')}
                                        </button>
                                        <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => { const status = window.prompt(localize('Record publisher reference outcome for this signal (won | lost | void) — editorial record, NOT a member trade:')); if (status) act('signal_record_reference_outcome', { id: signal.id, status, reason: 'manual evidence' }, localize('Reference outcome recorded.')); }}>
                                            {localize('Record outcome')}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                    </tbody>
                </table>
            </div>
            {nextPage !== null && (
                <button className='premium-btn premium-btn--ghost' disabled={loading || busy} onClick={() => void load(nextPage)}>
                    {localize('Load older signals')}
                </button>
            )}
            <p className='premium-page__hint' style={{ marginTop: 10 }}>
                {localize(
                    'Revocation, pause and expiry are enforced server-side on every request: a stale browser can never act on a signal that is no longer actionable. Publisher outcomes are editorial reference records — member P/L is only ever computed from that member’s own verified Deriv contracts.'
                )}
            </p>
        </div>
    );
};

export default AdminSignalsPage;

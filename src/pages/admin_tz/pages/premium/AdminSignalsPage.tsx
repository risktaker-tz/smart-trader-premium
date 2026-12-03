import '@/utils/premium/signal-controls.scss';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Radio } from 'lucide-react';
import { useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';
import './signals-admin.scss';
import { TAdminSignal } from './types';
import { CANDLE_MINUTES, PARTICIPATION_UNITS, signalDirectionLabel, type ParticipationUnit } from '@/utils/premium/signal-display';
import { SIGNAL_CONTRACTS } from '@/utils/premium/signal-contracts';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { normalizeContractFamilies } from '../../../../lib/range-trader/contract-catalog';

type TMarket = { symbol: string; label: string };
type TContractRow = { contract_type: string };
type TDurationRange = { duration_unit: string; min: number; max: number };
const DIRECTIONS = ['call', 'put'] as const;
type Direction = typeof DIRECTIONS[number];

const participationFields = (minutes: number | null, category: string) => {
    if (minutes == null) return { participation_value: category === 'long_term' ? '' : '10', participation_unit: 'm' as ParticipationUnit };
    const unit: ParticipationUnit = minutes % 1440 === 0 ? 'd' : minutes % 60 === 0 ? 'h' : 'm';
    return { participation_value: String(minutes / PARTICIPATION_UNITS[unit]), participation_unit: unit };
};
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

const readMarkets = (): TMarket[] =>
    [...new Map<string, TMarket>((api_base.active_symbols || []).flatMap(item => {
        const symbol: string | undefined = item.underlying_symbol ?? item.symbol;
        const label: string = item.underlying_symbol_name ?? item.display_name ?? symbol ?? '';
        return symbol && !Number(item.is_trading_suspended) ? [[symbol, { symbol, label }]] : [];
    })).values()].sort((left, right) => left.label.localeCompare(right.label));

const DURATION_PRESETS = [
    ...[5, 10, 15, 20, 30, 45].map(value => ({ value, unit: 'm', label: `${value} min` })),
    ...Array.from({ length: 24 }, (_, index) => ({
        value: index + 1,
        unit: 'h',
        label: `${index + 1} h`,
    })),
    ...[1, 2, 3, 7, 14, 30].map(value => ({ value, unit: 'd', label: `${value} d` })),
];

const durationKey = ({ value, unit }: { value: number; unit: string }) => `${value}${unit}`;

const emptyDraft = {
    id: '',
    version: 0,
    title: '',
    market_rationale: '',
    symbol: '',
    symbol_label: '',
    contract_category: '',
    direction: '',
    barrier: '',
    barrier2: '',
    duration_value: 0,
    duration_unit: '',
    entry_window_start: '',
    entry_window_end: '',
    preferred_entry_at: '',
    signal_expires_at: '',
    ...participationFields(10, 'short_term'),
    candle_seconds: 300,
    suggested_max_attempts: '',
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
    const [markets, setMarkets] = useState(readMarkets);
    const [terms, setTerms] = useState<{ symbol: string; rows: TContractRow[]; failed?: boolean } | null>(null);

    useEffect(() => {
        if (!showComposer) return;
        let active = true;
        const refresh = () => { if (active) setMarkets(readMarkets()); };
        refresh();
        window.addEventListener('bot.active_symbols.ready', refresh);
        if (!api_base.active_symbols?.length) {
            void (api_base.active_symbols_promise ?? api_base.getActiveSymbols()).then(refresh, refresh);
        }
        return () => {
            active = false;
            window.removeEventListener('bot.active_symbols.ready', refresh);
        };
    }, [showComposer]);

    useEffect(() => {
        if (!showComposer || !draft.symbol) return;
        let active = true;
        const read = async () => {
            try {
                const response = await api_base.api?.send({ contracts_for: draft.symbol }) as {
                    contracts_for?: { available?: TContractRow[] };
                } | undefined;
                const rows = response?.contracts_for?.available;
                if (active) setTerms({ symbol: draft.symbol, rows: rows ?? [], failed: !rows });
            } catch {
                if (active) setTerms({ symbol: draft.symbol, rows: [], failed: true });
            }
        };
        void read();
        return () => { active = false; };
    }, [draft.symbol, showComposer]);

    const rows = terms?.symbol === draft.symbol ? terms.rows : [];
    const rowsFor = (contract: typeof SIGNAL_CONTRACTS[number], direction: Direction) =>
        rows.filter(row => row.contract_type === contract.codes[direction]);
    const contracts = SIGNAL_CONTRACTS.filter(contract => DIRECTIONS.some(direction => rowsFor(contract, direction).length));
    const selectedContract = contracts.find(contract => contract.value === draft.contract_category);
    const directions = selectedContract
        ? DIRECTIONS.filter(direction => rowsFor(selectedContract, direction).length)
        : [];
    const direction = directions.find(candidate => candidate === draft.direction);
    const ranges: TDurationRange[] = selectedContract && direction
        ? normalizeContractFamilies(rowsFor(selectedContract, direction))[0]?.duration_ranges ?? []
        : [];
    const minDuration = (range: TDurationRange) => Math.max(range.min, Math.ceil(300 / UNIT_SECONDS[range.duration_unit]));
    const validDuration = (value: number, unit: string) =>
        value <= 3650 && ranges.some(range => range.duration_unit === unit && value >= minDuration(range) && value <= range.max)
        && value * UNIT_SECONDS[unit] <= (selectedContract?.maxSeconds ?? 0);
    const durationOptions = [...new Map([
        ...DURATION_PRESETS,
        ...ranges.flatMap(range => [minDuration(range), Math.min(range.max, 3650)].map(value => ({
            value, unit: range.duration_unit, label: `${value} ${range.duration_unit}`,
        }))),
        { value: draft.duration_value, unit: draft.duration_unit, label: `${draft.duration_value} ${draft.duration_unit}` },
    ].filter(item => validDuration(item.value, item.unit)).map(item => [durationKey(item), item])).values()]
        .sort((a, b) => a.value * UNIT_SECONDS[a.unit] - b.value * UNIT_SECONDS[b.unit]);
    const participationMinutes = draft.participation_value.trim() === ''
        ? null : Number(draft.participation_value) * PARTICIPATION_UNITS[draft.participation_unit];
    const participationValid = participationMinutes === null ||
        (Number.isSafeInteger(participationMinutes) && participationMinutes >= 10 && participationMinutes <= 2_147_483_647);
    const category = participationMinutes !== null && participationMinutes <= 45 ? 'short_term' : 'long_term';
    const canSave = Boolean(selectedContract && direction &&
        validDuration(draft.duration_value, draft.duration_unit) && participationValid);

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
                setDraft(emptyDraft);
                setShowComposer(false);
            }
            await load();
        }
        setBusy(false);
        return response.ok;
    };

    const editSignal = (signal: TAdminSignal) => {
        setDraft({
            id: signal.id,
            version: signal.version,
            title: signal.title,
            market_rationale: signal.market_rationale || '',
            symbol: signal.symbol,
            symbol_label: signal.symbol_label || '',
            contract_category: signal.contract_category,
            direction: signal.direction,
            barrier: signal.barrier || '',
            barrier2: signal.barrier2 ?? '',
            duration_value: signal.duration_value,
            duration_unit: signal.duration_unit,
            entry_window_start: toLocalInput(signal.entry_window_start),
            entry_window_end: toLocalInput(signal.entry_window_end),
            preferred_entry_at: toLocalInput(signal.preferred_entry_at || ''),
            signal_expires_at: toLocalInput(signal.signal_expires_at),
            ...participationFields(signal.participation_minutes, signal.category),
            candle_seconds: signal.candle_seconds ?? 300,
            suggested_max_attempts: String(signal.suggested_max_attempts ?? ''),
            max_recovery_attempts: signal.max_recovery_attempts,
            progression_type: signal.progression_type,
            stop_on_first_win: signal.stop_on_first_win,
            reason: '',
        });
        setShowComposer(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const saveDraft = (publishNow = false) => {
        const payload = {
            ...draft,
            category,
            participation_minutes: participationMinutes,
            entry_window_start: fromLocalInput(draft.entry_window_start),
            entry_window_end: fromLocalInput(category === 'long_term' ? draft.signal_expires_at : draft.entry_window_end),
            preferred_entry_at: fromLocalInput(draft.preferred_entry_at),
            signal_expires_at: fromLocalInput(draft.signal_expires_at),
            publish_now: publishNow,
            expected_version: draft.version,
            reason: draft.reason || (draft.id ? 'edited' : 'created'),
        };
        return act(
            draft.id ? 'signal_update' : 'signal_create',
            payload,
            draft.id
                ? localize('Signal saved as a new revision — members see the update on next fetch.')
                : publishNow ? localize('Signal published.') : localize('Signal created as a draft. Publish when ready.')
        );
    };

    const preview = async () => {
        setBusy(true);
        setError('');
        setNotice('');
        const payload = {
            ...draft,
            category,
            participation_minutes: participationMinutes,
            entry_window_start: fromLocalInput(draft.entry_window_start),
            entry_window_end: fromLocalInput(category === 'long_term' ? draft.signal_expires_at : draft.entry_window_end),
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
        <div className='premium-page premium-signal-controls'>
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
                    <button className='premium-btn premium-btn--primary' onClick={() => { setDraft(emptyDraft); setShowComposer(!showComposer); }}>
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
                            <select value={draft.symbol} onChange={event => {
                                const symbol = event.target.value;
                                setTerms(null);
                                setDraft({
                                    ...draft, symbol, symbol_label: markets.find(market => market.symbol === symbol)?.label ?? '',
                                    contract_category: '', direction: '', barrier: '', barrier2: '', duration_value: 0, duration_unit: '',
                                });
                            }}>
                                <option value=''>{localize('Select a market')}</option>
                                {draft.symbol && !markets.some(market => market.symbol === draft.symbol) && (
                                    <option value={draft.symbol}>{draft.symbol_label || draft.symbol}</option>
                                )}
                                {markets.map(market => <option key={market.symbol} value={market.symbol}>{market.label}</option>)}
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Contract type')}</span>
                            <select value={selectedContract?.value ?? ''} onChange={event =>
                                setDraft({ ...draft, contract_category: event.target.value, direction: '', barrier: '', barrier2: '', duration_value: 0, duration_unit: '' })
                            }>
                                <option value=''>{localize('Select a contract type')}</option>
                                {contracts.map(contract => <option key={contract.value} value={contract.value}>{contract.label}</option>)}
                            </select>
                        </label>
                        {terms?.failed && <p role='alert'>{localize('Deriv contract availability could not be loaded for this market.')}</p>}
                        {directions.length > 0 && (
                            <label className='premium-field'>
                                <span>{localize('Direction')}</span>
                                <select value={direction ?? ''} onChange={event =>
                                    setDraft({ ...draft, direction: event.target.value, barrier: '', barrier2: '', duration_value: 0, duration_unit: '' })
                                }>
                                    <option value=''>{localize('Select a direction')}</option>
                                    {directions.map(dir => <option key={dir} value={dir}>{signalDirectionLabel(draft.contract_category, dir)}</option>)}
                                </select>
                            </label>
                        )}
                        {selectedContract?.barrier && (
                            <label className='premium-field'>
                                <span>{selectedContract.barrier2 ? localize('Upper price barrier') : localize('Price barrier')}</span>
                                <input value={draft.barrier} onChange={e => setDraft({ ...draft, barrier: e.target.value })} placeholder='+0.5' />
                            </label>
                        )}
                        {selectedContract?.barrier2 && (
                            <label className='premium-field'>
                                <span>{localize('Lower price barrier')}</span>
                                <input value={draft.barrier2} onChange={event => setDraft({ ...draft, barrier2: event.target.value })} placeholder='-0.5' />
                            </label>
                        )}
                        <label className='premium-field'>
                            <span>{localize('Purchase duration')}</span>
                            <select
                                value={canSave ? durationKey({ value: draft.duration_value, unit: draft.duration_unit }) : ''}
                                onChange={event => {
                                    const option = durationOptions.find(item => durationKey(item) === event.target.value);
                                    setDraft({ ...draft, duration_value: option?.value ?? 0, duration_unit: option?.unit ?? '' });
                                }}
                            >
                                <option value=''>{localize('Select a purchase duration')}</option>
                                {durationOptions.map(option => (
                                    <option key={durationKey(option)} value={durationKey(option)}>{option.label}</option>
                                ))}
                            </select>
                        </label>
                    </div>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Participation duration')}</span>
                            <input
                                type='number'
                                min='0'
                                step='any'
                                value={draft.participation_value}
                                onChange={event => setDraft({ ...draft, participation_value: event.target.value })}
                                placeholder={localize('Until signal expiry')}
                            />
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Participation duration unit')}</span>
                            <select value={draft.participation_unit} onChange={event =>
                                setDraft({ ...draft, participation_unit: event.target.value as ParticipationUnit })
                            }>
                                <option value='m'>{localize('Minutes')}</option>
                                <option value='h'>{localize('Hours')}</option>
                                <option value='d'>{localize('Days')}</option>
                            </select>
                        </label>
                        <p className='premium-page__hint' aria-live='polite'>
                            {!participationValid
                                ? localize('Enter at least 10 minutes in whole-minute increments.')
                                : category === 'short_term' ? localize('Short-Term') : localize('Long-Term')}
                        </p>
                        {category === 'long_term' && (
                            <label className='premium-field'>
                                <span>{localize('Candle timeframe')}</span>
                                <select value={draft.candle_seconds} onChange={e => setDraft({ ...draft, candle_seconds: Number(e.target.value) })}>
                                    {CANDLE_MINUTES.map(minutes => (
                                        <option key={minutes} value={minutes * 60}>{minutes === 1440 ? '1 d' : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`}</option>
                                    ))}
                                </select>
                            </label>
                        )}
                        <label className='premium-field'>
                            <span>{localize('Preparation ends (earliest entry)')}</span>
                            <input type='datetime-local' value={draft.entry_window_start} onChange={e => setDraft({ ...draft, entry_window_start: e.target.value })} />
                        </label>
                        {category === 'short_term' && (
                            <label className='premium-field'>
                                <span>{localize('Entry window end')}</span>
                                <input type='datetime-local' value={draft.entry_window_end} onChange={e => setDraft({ ...draft, entry_window_end: e.target.value })} />
                            </label>
                        )}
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
                            <span>{localize('Suggested maximum attempts (optional)')}</span>
                            <input type='number' min={1} max={21} step={1} value={draft.suggested_max_attempts} onChange={e => setDraft({ ...draft, suggested_max_attempts: e.target.value })} />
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
                    <label className='signals-form-check'>
                        <input type='checkbox' checked={draft.stop_on_first_win} onChange={e => setDraft({ ...draft, stop_on_first_win: e.target.checked })} />
                        {localize('Stop recovery on first win')}
                    </label>
                    <label className='premium-field' style={{ marginTop: 8 }}>
                        <span>{localize('Change reason (audit trail)')}</span>
                        <input value={draft.reason} onChange={e => setDraft({ ...draft, reason: e.target.value })} />
                    </label>
                    <div className='premium-card__actions'>
                        <button className='premium-btn premium-btn--primary' disabled={busy || !canSave} onClick={() => saveDraft()}>
                            {draft.id ? localize('Save revision') : localize('Create draft')}
                        </button>
                        {!draft.id && (
                            <button className='premium-btn premium-btn--primary' disabled={busy || !canSave} onClick={() => saveDraft(true)}>
                                {localize('Publish')}
                            </button>
                        )}
                        <button className='premium-btn premium-btn--ghost' disabled={busy || !participationValid} onClick={preview}>
                            {localize('Validate / preview')}
                        </button>
                        <button className='premium-btn premium-btn--ghost' onClick={() => { setDraft(emptyDraft); setShowComposer(false); }}>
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
                                        {signalDirectionLabel(signal.contract_category, signal.direction)} · {signal.duration_value}{signal.duration_unit} · {signal.contract_category.replace(/_/g, ' ')}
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

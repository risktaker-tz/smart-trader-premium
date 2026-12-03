import '@/utils/premium/signal-controls.scss';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, RefreshCw, Radio } from 'lucide-react';
import { localize as translate, useTranslations } from '@deriv-com/translations';
import { premiumAdminAction } from '@/utils/premium/api';
import '@/components/premium/premium.scss';
import './signals-admin.scss';
import { TAdminSignal } from './types';
import { SIGNAL_MONEY_MANAGEMENT, signalDirectionLabel } from '@/utils/premium/signal-display';
import { SIGNAL_CONTRACTS } from '@/utils/premium/signal-contracts';
import { nextOpenSignalBoundary } from '@/utils/premium/signal-opening';
import { nextBoundaryMs } from '../../../../lib/range-trader/clock';
import { loadSignalCatalog, type SignalMarket, type SignalContractFamily, type SignalDurationRange } from '@/utils/premium/signal-catalog';
import { buildMarketCatalogGroups, ensureVolatilitySymbols, type TActiveSymbol } from '@/components/shared_ui/market-selector/market-catalog';

const DIRECTIONS = ['call', 'put'] as const;
type Direction = typeof DIRECTIONS[number];

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

const DAY_SECONDS = UNIT_SECONDS.d;
const CUSTOM_DAYS = 'custom-days';
const SUGGESTED_ENTRY_COUNT = 3;

const DURATION_PRESETS = [
    ...Array.from({ length: 55 }, (_, index) => index + 5).map(value => ({ value, unit: 'm', label: `${value} min` })),
    ...Array.from({ length: 24 }, (_, index) => ({
        value: index + 1,
        unit: 'h',
        label: `${index + 1} h`,
    })),
    { value: 1, unit: 'd', label: '1 day' },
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
    scheduled_at: '',
    signal_expires_at: '',
    suggested_max_attempts: String(SUGGESTED_ENTRY_COUNT),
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

const fromLocalInput = (value: string) => {
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : '';
};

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
    const [customDays, setCustomDays] = useState(false);
    const [manualSchedule, setManualSchedule] = useState(false);
    const [opening, setOpening] = useState<{ at?: number; error?: string; symbol: string; grid: number } | null>(null);
    const [openingCycle, setOpeningCycle] = useState(0);
    const serverOffset = useRef(0);
    const [markets, setMarkets] = useState<SignalMarket[]>([]);
    const [marketError, setMarketError] = useState('');
    const [marketRetry, setMarketRetry] = useState(0);
    const [termRetry, setTermRetry] = useState(0);
    const [terms, setTerms] = useState<{ symbol: string; families: SignalContractFamily[]; error?: string } | null>(null);
    const loadingSignals = useRef(false);

    useEffect(() => {
        if (!showComposer) return;
        let active = true;
        setMarketError('');
        void loadSignalCatalog().then(
            result => { if (active) setMarkets(result.markets ?? []); },
            (error: Error) => { if (active) setMarketError(error.message); }
        );
        return () => { active = false; };
    }, [showComposer, marketRetry]);

    useEffect(() => {
        if (!showComposer || !draft.symbol) return;
        let active = true;
        const symbol = draft.symbol;
        setTerms(null);
        void loadSignalCatalog(symbol).then(
            result => { if (active) setTerms({ symbol, families: result.families ?? [] }); },
            (error: Error) => { if (active) setTerms({ symbol, families: [], error: error.message }); }
        );
        return () => { active = false; };
    }, [draft.symbol, showComposer, termRetry]);

    const activeTerms = terms?.symbol === draft.symbol ? terms : null;
    const families = activeTerms?.families ?? [];
    const rangesFor = (contract: typeof SIGNAL_CONTRACTS[number], direction: Direction) =>
        (families.find(family => family.contract_type === contract.codes[direction])?.duration_ranges ?? [])
            .filter(range => range.max * UNIT_SECONDS[range.duration_unit] >= 300);
    const contracts = SIGNAL_CONTRACTS.filter(contract => DIRECTIONS.some(direction => rangesFor(contract, direction).length));
    const selectedContract = contracts.find(contract => contract.value === draft.contract_category);
    const directions = selectedContract ? DIRECTIONS.filter(direction => rangesFor(selectedContract, direction).length) : [];
    const direction = directions.find(candidate => candidate === draft.direction);
    const ranges = selectedContract && direction ? rangesFor(selectedContract, direction) : [];
    const minDuration = (range: SignalDurationRange) => Math.max(range.min, Math.ceil(300 / UNIT_SECONDS[range.duration_unit]));
    const validDuration = (value: number, unit: string) =>
        Number.isInteger(value) && value <= 3650 && ranges.some(range => range.duration_unit === unit && value >= minDuration(range) && value <= range.max)
        && value * UNIT_SECONDS[unit] <= (selectedContract?.maxSeconds ?? 0);
    const maxCustomDays = Math.min(365, Math.floor((selectedContract?.maxSeconds ?? 0) / DAY_SECONDS));
    const customDayRanges = ranges
        .filter(range => range.duration_unit === 'd')
        .map(range => ({ min: Math.max(2, range.min), max: Math.min(maxCustomDays, range.max) }))
        .filter(range => range.min <= range.max);
    const minDays = customDayRanges.length ? Math.min(...customDayRanges.map(range => range.min)) : 2;
    const maxDays = customDayRanges.length ? Math.max(...customDayRanges.map(range => range.max)) : undefined;
    const durationValid = validDuration(draft.duration_value, draft.duration_unit) &&
        (!customDays || customDayRanges.some(range => draft.duration_value >= range.min && draft.duration_value <= range.max));
    const draftDuration = { value: draft.duration_value, unit: draft.duration_unit };
    const durationOptions = [...new Map([
        ...DURATION_PRESETS,
        ...ranges.flatMap(range => [minDuration(range), Math.min(range.max, 3650)].map(value => ({
            value, unit: range.duration_unit, label: `${value} ${range.duration_unit}`,
        }))),
        { ...draftDuration, label: `${draft.duration_value} ${draft.duration_unit}` },
    ].filter(item => {
        const seconds = item.value * UNIT_SECONDS[item.unit];
        const savedDuration = draft.id && !customDays && durationKey(item) === durationKey(draftDuration);
        return validDuration(item.value, item.unit) && (seconds <= DAY_SECONDS || savedDuration);
    }).map(item => [durationKey(item), item])).values()]
        .sort((a, b) => a.value * UNIT_SECONDS[a.unit] - b.value * UNIT_SECONDS[b.unit]);
    const dailyOptions = durationOptions.filter(item => item.value * UNIT_SECONDS[item.unit] === DAY_SECONDS);
    const dailyOption = dailyOptions.find(item => durationKey(item) === durationKey(draftDuration)) ??
        dailyOptions.find(item => item.unit === 'd') ?? dailyOptions[0];
    const presetOptions = durationOptions.filter(item => item.value * UNIT_SECONDS[item.unit] !== DAY_SECONDS || item === dailyOption);
    const marketGroups = useMemo(() => {
        if (!markets.length) return [];
        const symbols: TActiveSymbol[] = markets.map(({ label, ...market }) => ({
            ...market,
            market: market.market || '',
            market_display_name: market.market_display_name || market.market || 'Markets',
            display_name: label,
        }));
        return buildMarketCatalogGroups(ensureVolatilitySymbols(symbols), ['synthetic_index']);
    }, [markets]);
    const marketOptions = marketGroups.flatMap(group => group.subgroups.flatMap(subgroup => subgroup.items));
    const grid = durationValid ? draft.duration_value * UNIT_SECONDS[draft.duration_unit] : 0;
    useEffect(() => {
        setOpening(null);
        if (!showComposer || !draft.symbol || !Number.isSafeInteger(grid) || grid < 300) return;
        let active = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        void nextOpenSignalBoundary(draft.symbol, grid, Date.now() + serverOffset.current).then(at => {
            if (!active) return;
            const remaining = at - Date.now() - serverOffset.current;
            if (remaining <= 0) { setOpeningCycle(value => value + 1); return; }
            setOpening({ at, symbol: draft.symbol, grid });
            timer = setTimeout(() => setOpeningCycle(value => value + 1), Math.min(remaining + 100, 2_147_483_647));
        }, (error: Error) => { if (active) setOpening({ error: error.message, symbol: draft.symbol, grid }); });
        return () => { active = false; clearTimeout(timer); };
    }, [showComposer, draft.symbol, grid, openingCycle]);
    const currentOpening = opening?.symbol === draft.symbol && opening.grid === grid ? opening : null;
    const scheduledAt = manualSchedule ? fromLocalInput(draft.scheduled_at) : currentOpening?.at ? new Date(currentOpening.at).toISOString() : '';
    const scheduledInput = manualSchedule ? draft.scheduled_at : toLocalInput(scheduledAt);
    const firstEntry = scheduledAt && grid ? nextBoundaryMs(Date.parse(scheduledAt), grid) : null;
    const suggestedExpiry = firstEntry === null ? '' :
        new Date(firstEntry + SUGGESTED_ENTRY_COUNT * grid * 1000).toISOString();
    const expiresAt = draft.signal_expires_at ? fromLocalInput(draft.signal_expires_at) : suggestedExpiry;
    const expiryInput = draft.signal_expires_at || toLocalInput(suggestedExpiry);
    const suggestedEntries = firstEntry === null ? [] : Array.from({ length: SUGGESTED_ENTRY_COUNT }, (_, index) =>
        firstEntry + index * grid * 1000).filter(at => at < Date.parse(expiresAt));
    const scheduleValid = Boolean(scheduledAt && expiresAt && expiresAt > scheduledAt);
    const titleLength = draft.title.trim().length;
    const canSave = Boolean(selectedContract && direction && (titleLength === 0 || titleLength >= 3) &&
        durationValid && scheduleValid);

    const load = useCallback(async (page = 1) => {
        if (loadingSignals.current) return;
        loadingSignals.current = true;
        setLoading(true);
        setError('');
        const response = await premiumAdminAction<{ signals: TAdminSignal[]; next_page: number | null; server_time?: string }>('signal_list', { page });
        if (!response.ok) {
            setError(response.error || translate('Failed to load signals.'));
        } else {
            const serverTime = Date.parse(response.data?.server_time ?? '');
            if (Number.isFinite(serverTime)) serverOffset.current = serverTime - Date.now();
            const incoming = response.data?.signals || [];
            setSignals(current => page === 1
                ? incoming
                : [...current, ...incoming.filter(signal => !current.some(existing => existing.id === signal.id))]);
            setNextPage(response.data?.next_page ?? null);
        }
        loadingSignals.current = false;
        setLoading(false);
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const act = async (action: string, args: Record<string, unknown>, successMessage: string) => {
        setBusy(true);
        setError('');
        setNotice('');
        const response = await premiumAdminAction<{ signal?: TAdminSignal }>(action, args);
        if (!response.ok) {
            setError(response.error || localize('Action failed.'));
        } else {
            setNotice(response.data?.signal?.effective_status === 'scheduled' && (action === 'signal_publish' || args.publish_now === true)
                ? localize('Signal published to Upcoming.') : successMessage);
            if (action !== 'signal_preview') {
                setDraft(emptyDraft); setCustomDays(false); setManualSchedule(false);
                setShowComposer(false);
            }
            await load();
        }
        setBusy(false);
        return response.ok;
    };

    const editSignal = (signal: TAdminSignal) => {
        setCustomDays(signal.duration_unit === 'd' && signal.duration_value > 1);
        setManualSchedule(true);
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
            scheduled_at: toLocalInput(signal.entry_window_start),
            signal_expires_at: toLocalInput(signal.signal_expires_at),
            suggested_max_attempts: String(signal.suggested_max_attempts ?? ''),
            max_recovery_attempts: signal.max_recovery_attempts,
            progression_type: signal.progression_type,
            stop_on_first_win: signal.stop_on_first_win,
            reason: '',
        });
        setShowComposer(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const draftPayload = () => ({
        ...draft,
        scheduled_at: scheduledAt,
        signal_expires_at: expiresAt,
    });

    const saveDraft = (publishNow = false) => act(
        draft.id ? 'signal_update' : 'signal_create',
        {
            ...draftPayload(),
            publish_now: publishNow,
            expected_version: draft.version,
            reason: draft.reason || (draft.id ? 'edited' : 'created'),
        },
        draft.id
            ? localize('Signal saved as a new revision.')
            : publishNow ? localize('Signal published.') : localize('Signal created as a draft. Publish when ready.')
    );

    const preview = async () => {
        setBusy(true);
        setError('');
        setNotice('');
        const payload = draftPayload();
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
                    <button className='premium-btn premium-btn--primary' onClick={() => { setDraft(emptyDraft); setCustomDays(false); setManualSchedule(false); setShowComposer(!showComposer); }}>
                        <Plus size={14} /> {localize('Create signal')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => act('signal_reconcile', {}, localize('Reconcile complete — expired signals materialized by server clock.'))}>
                        <RefreshCw size={14} /> {localize('Reconcile expiry')}
                    </button>
                    <button className='premium-btn premium-btn--ghost' onClick={() => void load()} disabled={busy || loading}>
                        {localize('Refresh')}
                    </button>
                </div>
            </div>

            {notice && !showComposer && <div role='status' className='premium-alert premium-alert--info'>{notice}</div>}
            {error && !showComposer && <div role='alert' className='premium-alert premium-alert--error'>{error}</div>}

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
                        <span>{localize('Title (optional)')}</span>
                        <input maxLength={120} value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder={localize('Generated from the market and direction')} />
                        {titleLength > 0 && titleLength < 3 && <small role='alert'>{localize('Use at least three characters or leave the title blank.')}</small>}
                    </label>
                    <label className='premium-field'>
                        <span>{localize('Signal description')}</span>
                        <textarea rows={3} maxLength={1000} value={draft.market_rationale} onChange={e => setDraft({ ...draft, market_rationale: e.target.value })} />
                    </label>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Market')}</span>
                            <select value={draft.symbol} disabled={!markets.length && !draft.symbol} onChange={event => {
                                const symbol = event.target.value;
                                setTerms(null);
                                setCustomDays(false);
                                setDraft({
                                    ...draft, symbol, symbol_label: marketOptions.find(item => item.symbol.symbol === symbol)?.displayName ?? '',
                                    contract_category: '', direction: '', barrier: '', barrier2: '', duration_value: 0, duration_unit: '',
                                });
                            }}>
                                <option value=''>{localize(!markets.length && !marketError ? 'Loading markets…' : 'Select a market')}</option>
                                {draft.symbol && !marketOptions.some(item => item.symbol.symbol === draft.symbol) && (
                                    <option value={draft.symbol}>{draft.symbol_label || draft.symbol}</option>
                                )}
                                {marketGroups.flatMap(group => group.subgroups.map(subgroup => (
                                    <optgroup key={`${group.name}-${subgroup.name}`} label={subgroup.name === 'Other' ? group.name : `${group.name} · ${subgroup.name}`}>
                                        {subgroup.items.map(({ symbol, displayName }) => <option key={symbol.symbol} value={symbol.symbol}>{displayName}</option>)}
                                    </optgroup>
                                )))}
                            </select>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Contract type')}</span>
                            <select value={selectedContract?.value ?? ''} disabled={!contracts.length} onChange={event => {
                                setCustomDays(false);
                                setDraft({ ...draft, contract_category: event.target.value, direction: '', barrier: '', barrier2: '', duration_value: 0, duration_unit: '' });
                            }}>
                                <option value=''>{localize(!draft.symbol ? 'Select a market first' : !activeTerms ? 'Loading contracts…' : activeTerms.error ? 'Contracts temporarily unavailable' : 'Select a contract type')}</option>
                                {contracts.map(contract => <option key={contract.value} value={contract.value}>{contract.label}</option>)}
                            </select>
                        </label>
                        {marketError && (
                            <div role='alert'>
                                {marketError}{' '}
                                <button type='button' className='premium-btn premium-btn--ghost' onClick={() => setMarketRetry(value => value + 1)}>
                                    {localize('Retry markets')}
                                </button>
                            </div>
                        )}
                        {activeTerms?.error && (
                            <div role='alert'>
                                {activeTerms.error}{' '}
                                <button type='button' className='premium-btn premium-btn--ghost' onClick={() => setTermRetry(value => value + 1)}>
                                    {localize('Retry contracts')}
                                </button>
                            </div>
                        )}
                        {activeTerms && !activeTerms.error && !contracts.length && (
                            <p role='status'>{localize('No supported Live Signal contracts are available for this market.')}</p>
                        )}
                        {directions.length > 0 && (
                            <label className='premium-field'>
                                <span>{localize('Direction')}</span>
                                <select value={direction ?? ''} onChange={event => {
                                    setCustomDays(false);
                                    setDraft({ ...draft, direction: event.target.value, barrier: '', barrier2: '', duration_value: 0, duration_unit: '' });
                                }}>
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
                                value={customDays ? CUSTOM_DAYS : durationValid ? durationKey({ value: draft.duration_value, unit: draft.duration_unit }) : ''}
                                disabled={!presetOptions.length && !customDayRanges.length && !customDays}
                                onChange={event => {
                                    const isCustom = event.target.value === CUSTOM_DAYS;
                                    const option = presetOptions.find(item => durationKey(item) === event.target.value);
                                    setCustomDays(isCustom);
                                    setDraft({ ...draft, duration_value: option?.value ?? 0, duration_unit: isCustom ? 'd' : option?.unit ?? '' });
                                }}
                            >
                                <option value=''>{localize(direction ? 'Select a purchase duration' : 'Select a contract and direction first')}</option>
                                {presetOptions.map(option => (
                                    <option key={durationKey(option)} value={durationKey(option)}>
                                        {option === dailyOption ? localize('1 day') : option.label}
                                    </option>
                                ))}
                                {(customDays || customDayRanges.length > 0) && (
                                    <option value={CUSTOM_DAYS}>{localize('Custom days')}</option>
                                )}
                            </select>
                        </label>
                        {customDays && (
                            <label className='premium-field'>
                                <span>{localize('Number of days')}</span>
                                <input
                                    type='number'
                                    min={minDays}
                                    max={maxDays}
                                    step={1}
                                    value={draft.duration_value || ''}
                                    onChange={event => setDraft({ ...draft, duration_value: Number(event.target.value) })}
                                />
                                {draft.duration_value !== 0 && !durationValid && (
                                    <small role='alert'>{localize('Enter a whole number of days supported by this contract.')}</small>
                                )}
                            </label>
                        )}
                    </div>
                    <p className='premium-page__hint'>{localize('The suggested entry is at the opening of a candle of the purchase duration.')}</p>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>
                            <span>{localize('Suggested money management')}</span>
                            <select value={draft.progression_type} onChange={event => setDraft({ ...draft, progression_type: event.target.value })}>
                                {SIGNAL_MONEY_MANAGEMENT.map(method => (
                                    <option key={method.value} value={method.value}>{localize(method.label)}</option>
                                ))}
                            </select>
                            <small className='premium-page__hint'>{localize('Members choose their own money management settings.')}</small>
                        </label>
                        <label className='premium-field'>
                            <span>{localize('Scheduled time')}</span>
                            <input type='datetime-local' value={scheduledInput} onChange={event => { setManualSchedule(true); setDraft({ ...draft, scheduled_at: event.target.value }); }} />
                            <small className='premium-page__hint'>{Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
                        </label>
                        <div>
                            {currentOpening?.at && <span>{localize('Next candle opening')} · {new Date(currentOpening.at).toLocaleString()}</span>}
                            {currentOpening?.error && <small role='status'>{currentOpening.error}</small>}
                            <button type='button' className='premium-btn premium-btn--ghost' disabled={!currentOpening?.at} onClick={() => setManualSchedule(false)}>{localize('Use next candle opening')}</button>
                        </div>
                        <label className='premium-field'>
                            <span>{localize('Signal expiry')}</span>
                            <input type='datetime-local' value={expiryInput} min={scheduledInput || undefined} onChange={event => setDraft({ ...draft, signal_expires_at: event.target.value })} />
                            <small className='premium-page__hint'>{localize('Defaults to the close of the third candle.')}</small>
                        </label>
                        {draft.signal_expires_at && suggestedExpiry && (
                            <div>
                                <button type='button' className='premium-btn premium-btn--ghost'
                                    onClick={() => setDraft(current => ({ ...current, signal_expires_at: '' }))}>
                                    {localize('Use suggested expiry')}
                                </button>
                            </div>
                        )}
                        {suggestedEntries.length > 0 && (
                            <div>
                                <p className='premium-page__hint'>{localize('Suggested entry openings')}</p>
                                <ol aria-label={localize('Suggested entry openings')}>
                                    {suggestedEntries.map(at => (
                                        <li key={at}><time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString()}</time></li>
                                    ))}
                                </ol>
                            </div>
                        )}
                        {scheduledInput && expiryInput && !scheduleValid && (
                            <p role='alert'>{localize('Signal expiry must be after the scheduled time.')}</p>
                        )}
                        <label className='premium-field'>
                            <span>{localize('Suggested maximum purchases (optional)')}</span>
                            <input type='number' min={1} max={21} step={1} value={draft.suggested_max_attempts} onChange={event => setDraft({ ...draft, suggested_max_attempts: event.target.value })} />
                        </label>
                    </div>
                    <details>
                        <summary>{localize('More signal settings')}</summary>
                        <div className='premium-grid-2'>
                            <label className='premium-field'>
                                <span>{localize('Suggested maximum recovery attempts')}</span>
                                <input type='number' min={0} max={20} step={1} value={draft.max_recovery_attempts} onChange={event => setDraft({ ...draft, max_recovery_attempts: Number(event.target.value) })} />
                            </label>
                            <label className='premium-field'>
                                <span>{localize('Change reason')}</span>
                                <input value={draft.reason} onChange={event => setDraft({ ...draft, reason: event.target.value })} />
                            </label>
                        </div>
                        {draft.progression_type === 'martingale' && (
                            <label className='signals-form-check'>
                                <input type='checkbox' checked={draft.stop_on_first_win} onChange={event => setDraft({ ...draft, stop_on_first_win: event.target.checked })} />
                                {localize('Suggest stopping recovery after the first win')}
                            </label>
                        )}
                    </details>
                    {error && <div role='alert' className='premium-alert premium-alert--error'>{error}</div>}
                    {notice && <div role='status' className='premium-alert premium-alert--info'>{notice}</div>}
                    <div className='premium-card__actions'>
                        <button className='premium-btn premium-btn--primary' disabled={busy || !canSave} onClick={() => saveDraft()}>
                            {draft.id ? localize('Save revision') : localize('Create draft')}
                        </button>
                        {!draft.id && (
                            <button className='premium-btn premium-btn--primary' disabled={busy || !canSave} onClick={() => saveDraft(true)}>
                                {localize('Publish')}
                            </button>
                        )}
                        <button className='premium-btn premium-btn--ghost' disabled={busy || !canSave} onClick={preview}>
                            {localize('Validate / preview')}
                        </button>
                        <button className='premium-btn premium-btn--ghost' onClick={() => { setDraft(emptyDraft); setCustomDays(false); setManualSchedule(false); setShowComposer(false); }}>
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

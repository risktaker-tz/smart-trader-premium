import { useCallback, useEffect, useRef, useState } from 'react';
import { premiumAdminAction } from '@/utils/premium/api';
import './admin-signal-lab.scss';

type Market = { symbol: string; label: string; market_display_name?: string };
type Contract = 'rise_fall' | 'rise_fall_boom_crash';
type Direction = 'CALL' | 'PUT';
type Unit = 's' | 'm' | 'h' | 'd';
const durationFactors: Record<Unit, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const minimumDuration = (unit: Unit) => Math.ceil(300 / durationFactors[unit]);
const validDuration = (value: string, unit: Unit) => /^\d+$/.test(value) &&
    Number.isSafeInteger(Number(value)) && Number(value) >= minimumDuration(unit) &&
    Number(value) * durationFactors[unit] <= 365 * 86400;

type Settings = Record<string, string | number | boolean | null>;
type Timing = { entry_at: string; closes_at: string };
type Signal = Timing & {
    id: string;
    revision: number;
    market_symbol: string;
    contract_family: Contract;
    direction: Direction;
    duration_value: number;
    duration_unit: Unit;
    suggested_settings: Settings;
};
type Catalog = { markets: Market[]; draft_defaults: Settings; market_list_refreshing?: boolean; retry_after_seconds?: number };
type Feed = { signals: Signal[]; has_more: boolean };
type Sections = { published: Feed; expired: Feed; archived?: Feed; server_time: string };
type Preview = { symbol: string; requestId: string; published?: boolean };

const call = <T,>(action: string, args: Record<string, unknown> = {}) => premiumAdminAction<T>(action, args, 'signal-lab');
const newId = () => {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
};
const contractName = (type: Contract) => type === 'rise_fall' ? 'Rise/Fall' : 'Rise/Fall for Boom & Crash Indices';

const utcDate = (text: string) => {
    const date = new Date(text);
    return Number.isFinite(date.valueOf()) ? date.toISOString() : '';
};
const localInput = (value: string) => {
    if (!value) return '';
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
};

export default function AdminSignalLabPage() {
    const [catalog, setCatalog] = useState<Catalog>();
    const [sections, setSections] = useState<Sections>();
    const [publishedPage, setPublishedPage] = useState(0);
    const [expiredPage, setExpiredPage] = useState(0);
    const [archivedPage, setArchivedPage] = useState(0);
    const [serverOffset, setServerOffset] = useState(0);
    const [editing, setEditing] = useState<Signal>();
    const [composerOpen, setComposerOpen] = useState(false);
    const [previews, setPreviews] = useState<Preview[]>([]);
    const [marketQuery, setMarketQuery] = useState('');
    const [marketOpen, setMarketOpen] = useState(false);
    const marketButton = useRef<HTMLButtonElement>(null);
    const [catalogBusy, setCatalogBusy] = useState(false);
    const [duration, setDuration] = useState('');
    const [unit, setUnit] = useState<Unit>('m');
    const [family, setFamily] = useState<Contract>('rise_fall');
    const [direction, setDirection] = useState<Direction>('CALL');
    const [timing, setTiming] = useState<Timing>({ entry_at: '', closes_at: '' });
    const [settings, setSettings] = useState<Settings>({});
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const generation = useRef(0);
    const listGeneration = useRef(0);
    const saving = useRef(false);
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    const refresh = useCallback(async (nextPublished = 0, nextExpired = 0, nextArchived = 0) => {
        const requestId = ++listGeneration.current;
        const result = await call<Sections>('list_sections', { published_page: nextPublished, expired_page: nextExpired, archived_page: nextArchived });
        if (requestId !== listGeneration.current) return;
        if (!result.ok || !result.data) {
            setError(result.error ?? 'Could not load signals.');
            return;
        }
        setSections(result.data);
        setServerOffset(Date.parse(result.data.server_time) - Date.now());
        setPublishedPage(nextPublished);
        setExpiredPage(nextExpired);
        setArchivedPage(nextArchived);
    }, []);

    const load = useCallback(async () => {
        setCatalogBusy(true);
        try {
            const result = await call<Catalog>('catalog');
            if (!result.ok || !result.data) {
                setError(result.error ?? 'Could not load the market catalog.');
                return;
            }
            const data = result.data;
            setCatalog(current => data.markets.length || !current?.markets.length ? data : { ...data, markets: current.markets });
            setSettings(current => ({ ...data.draft_defaults, ...current }));
        } finally {
            setCatalogBusy(false);
        }
    }, []);

    useEffect(() => { void refresh(); }, [refresh]);
    useEffect(() => { if (composerOpen && !catalog) void load(); }, [composerOpen, catalog, load]);
    useEffect(() => {
        const expiry = Math.min(...(sections?.published.signals ?? []).map(signal => Date.parse(signal.closes_at)));
        if (!Number.isFinite(expiry)) return;
        const delay = Math.min(2147483647, Math.max(250, expiry - (Date.now() + serverOffset) + 100));
        const timeout = window.setTimeout(() => void refresh(publishedPage, expiredPage, archivedPage), delay);
        return () => window.clearTimeout(timeout);
    }, [sections, serverOffset, publishedPage, expiredPage, archivedPage, refresh]);

    const reset = () => {
        setComposerOpen(true);
        generation.current += 1;
        setEditing(undefined);
        setPreviews([]);
        setMarketQuery('');
        setMarketOpen(false);
        setDuration('');
        setUnit('m');
        setFamily('rise_fall');
        setDirection('CALL');
        setTiming({ entry_at: '', closes_at: '' });
        setSettings(catalog?.draft_defaults ?? {});
        setError('');
        setNotice('');
    };

    const renewDrafts = () => setPreviews(current => current.map(item =>
        item.published ? item : { symbol: item.symbol, requestId: newId() }
    ));

    const suggest = async (value: string, chosenUnit: Unit, preserveOnFailure = false) => {
        const token = ++generation.current;
        if (!preserveOnFailure) setTiming({ entry_at: '', closes_at: '' });
        if (!validDuration(value, chosenUnit)) return;
        const result = await call<Timing>('suggest_schedule', { duration_value: Number(value), duration_unit: chosenUnit });
        if (token !== generation.current) return;
        if (!result.ok || !result.data) setError(result.error ?? 'Could not suggest timing.');
        else { setTiming(result.data); setError(''); }
    };

    const changeTiming = (field: keyof Timing, value: string) => {
        generation.current += 1;
        setTiming(current => ({ ...current, [field]: utcDate(value) }));
        renewDrafts();
    };

    const beginEdit = (signal: Signal) => {
        setComposerOpen(true);
        generation.current += 1;
        setEditing(signal);
        setMarketQuery('');
        setMarketOpen(false);
        setPreviews([{ symbol: signal.market_symbol, requestId: newId() }]);
        setDuration(String(signal.duration_value));
        setUnit(signal.duration_unit);
        setFamily(signal.contract_family);
        setDirection(signal.direction);
        setTiming({ entry_at: utcDate(signal.entry_at), closes_at: utcDate(signal.closes_at) });
        setSettings(signal.suggested_settings);
        setError('');
        setNotice('');
    };

    const write = async (preview: Preview) => {
        if (saving.current || preview.published || !validDuration(duration, unit) || !timing.entry_at || !timing.closes_at) return;
        saving.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await call<{ signal: Signal }>(editing ? 'edit' : 'publish', {
                ...timing,
                id: editing?.id,
                revision: editing?.revision,
                request_id: preview.requestId,
                market_symbol: preview.symbol,
                contract_family: family,
                direction,
                duration_value: Number(duration),
                duration_unit: unit,
                suggested_settings: settings,
            });
            if (!result.ok || !result.data) {
                setError(result.error ?? 'Could not confirm this change. Retry the same preview.');
                return;
            }
            setComposerOpen(false);
            setEditing(undefined);
            setPreviews([]);
            setNotice(editing ? 'Saved to the existing signal.' : 'Published one signal for ' + preview.symbol + '.');
            await refresh();
        } finally {
            setBusy(false);
            saving.current = false;
        }
    };

    const archive = async (id: string) => {
        if (saving.current) return;
        saving.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await call<{ archived: boolean }>('archive', { id });
            if (!result.ok || !result.data?.archived) {
                setError(result.error ?? 'Could not archive this signal.');
                return;
            }
            setNotice('Expired signal archived. Member runs are unchanged.');
            await refresh(publishedPage, 0, 0);
        } finally {
            setBusy(false);
            saving.current = false;
        }
    };

    const permanentlyDelete = async (signal: Signal) => {
        if (saving.current || !window.confirm(
            `Permanently delete the expired ${signal.market_symbol} signal? This cannot be undone. Member trade and settlement history will stay intact.`
        )) return;
        saving.current = true;
        setBusy(true);
        setError('');
        setNotice('');
        try {
            const result = await call<{ deleted: boolean }>('delete_expired', { id: signal.id, confirmed: true });
            if (!result.ok || !result.data?.deleted) {
                setError(result.error ?? 'Could not delete this signal.');
                return;
            }
            setNotice('Signal permanently deleted. Member runs are unchanged.');
            await refresh(publishedPage, 0, 0);
        } finally {
            setBusy(false);
            saving.current = false;
        }
    };

    const updateSetting = (key: string, value: string | number | boolean | null) => {
        setSettings(current => ({ ...current, [key]: value }));
        renewDrafts();
    };
    const numberField = (key: string, label: string, step = '1') => (
        <label className='premium-field' key={key}>{label}
            <input type='number' min='0' step={step} value={String(settings[key] ?? '')}
                onChange={e => updateSetting(key, e.target.value === '' ? null : Number(e.target.value))} />
        </label>
    );
    const selectField = (key: string, label: string, items: [string, string][]) => (
        <label className='premium-field' key={key}>{label}
            <select value={String(settings[key] ?? '')} onChange={e => updateSetting(key, e.target.value || null)}>
                {items.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
            </select>
        </label>
    );
    const marketFilter = marketQuery.trim().toLocaleLowerCase();
    const visibleMarkets = (catalog?.markets ?? []).filter(market =>
        `${market.label} ${market.symbol} ${market.market_display_name ?? ''}`.toLocaleLowerCase().includes(marketFilter)
    ).sort((left, right) => left.label.localeCompare(right.label, undefined, { numeric: true }));
    const selectedMarketLabel = catalog?.markets.find(m => m.symbol === previews[0]?.symbol)?.label ?? previews[0]?.symbol;
    const chooseMarket = (symbol: string) => {
        const draft = { symbol, requestId: newId() };
        setPreviews(current => current[0]?.symbol === symbol ? current : [draft]);
        setMarketQuery('');
        setMarketOpen(false);
        marketButton.current?.focus();
    };

    return (
        <section className='premium-page signal-admin'>
            <header className='premium-page__header'>
                <div><h2>Signal Lab</h2><p className='premium-page__hint'>Prepare, preview and publish individual signals. Publishing never starts a member trade.</p></div>
                <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={reset}>New Signal</button>
            </header>
            {error && <p className='premium-alert premium-alert--error' role='alert'>{error}</p>}
            {notice && <p className='premium-alert premium-alert--info' role='status'>{notice}</p>}
                {composerOpen && <fieldset className='premium-card signal-admin__composer' disabled={busy}>
                    <legend>{editing ? 'Edit published signal · revision ' + editing.revision : 'Create signal'}</legend>
                    <section className='signal-admin__step' aria-labelledby='signal-lab-market-heading'>
                    <h3 id='signal-lab-market-heading'>Market &amp; contract</h3>
                    {editing || previews[0]?.published ? <p><strong>Market:</strong> {selectedMarketLabel}</p> : (
                        <div className='signal-admin__market'>
                            <button ref={marketButton} type='button' className='premium-btn premium-btn--ghost' aria-expanded={marketOpen}
                                aria-controls='signal-lab-market-options' onClick={() => setMarketOpen(value => !value)}>
                                {selectedMarketLabel ?? 'Choose market'}
                            </button>
                            <div className='signal-admin__market-options' id='signal-lab-market-options' hidden={!marketOpen} onKeyDown={event => {
                                if (event.key !== 'Escape') return;
                                event.preventDefault();
                                setMarketOpen(false);
                                marketButton.current?.focus();
                            }}>
                            <label className='premium-field'>Search markets
                                <input type='search' placeholder='Name or symbol' value={marketQuery}
                                    onChange={event => setMarketQuery(event.target.value)} />
                            </label>
                            <div role='group' aria-label='Available markets' className='signal-admin__market-list'>
                                {visibleMarkets.length === 0 && (catalog?.markets.length ? <p>No markets match your search.</p> : (
                                    <p role='status'>{catalogBusy ? 'Loading markets…' : 'Market list is refreshing. You can set up the rest of the signal now.'}</p>
                                ))}
                                {visibleMarkets.map(market => <div key={market.symbol}>
                                    <button type='button' className='premium-btn premium-btn--ghost' aria-pressed={previews[0]?.symbol === market.symbol}
                                        onClick={() => chooseMarket(market.symbol)}>{market.label} · {market.market_display_name ?? market.symbol}</button>
                                </div>)}
                            </div>
                            {!catalog?.markets.length && !catalogBusy && <button type='button' className='premium-btn premium-btn--ghost'
                                onClick={() => void load()}>Refresh markets</button>}
                            </div>
                        </div>
                    )}
                    <div className='premium-grid-2'>
                        <label className='premium-field'>Contract
                            <select disabled={Boolean(editing)} value={family} onChange={e => { setFamily(e.target.value as Contract); renewDrafts(); }}>
                                <option value='rise_fall'>Rise/Fall</option>
                                <option value='rise_fall_boom_crash'>Rise/Fall for Boom &amp; Crash Indices</option>
                            </select>
                        </label>
                        <label className='premium-field'>Suggested direction
                            <select value={direction} onChange={e => { setDirection(e.target.value as Direction); renewDrafts(); }}>
                                <option value='CALL'>Rise</option><option value='PUT'>Fall</option>
                            </select>
                        </label>
                    </div>
                    </section>
                    <section className='signal-admin__step' aria-labelledby='signal-lab-schedule-heading'>
                    <h3 id='signal-lab-schedule-heading'>Duration &amp; schedule</h3>
                    <div className='premium-grid-2'>
                        <label className='premium-field'>Purchase duration
                            <input value={duration} type='number' min={minimumDuration(unit)} step='1' placeholder='Choose duration'
                                onChange={e => { const value = e.target.value; setDuration(value); renewDrafts(); void suggest(value, unit); }} />
                        </label>
                        <label className='premium-field'>Duration unit
                            <select value={unit} onChange={e => { const chosen = e.target.value as Unit; setUnit(chosen); renewDrafts(); void suggest(duration, chosen); }}>
                                <option value='s'>Seconds</option><option value='m'>Minutes</option>
                                <option value='h'>Hours</option><option value='d'>Days</option>
                            </select>
                        </label>
                        <label className='premium-field'>First synchronized entry ({timezone})
                            <input type='datetime-local' step='1' value={localInput(timing.entry_at)} onChange={e => changeTiming('entry_at', e.target.value)} />
                        </label>
                        <label className='premium-field'>Enrollment closes ({timezone})
                            <input type='datetime-local' step='1' value={localInput(timing.closes_at)} onChange={e => changeTiming('closes_at', e.target.value)} />
                        </label>
                    </div>
                    <p className='premium-page__hint'>Signal Lab requires at least 5 minutes. The suggested entry uses the next timeframe boundary. Enrollment is suggested to close three windows later.</p>
                    <button type='button' className='premium-btn premium-btn--ghost' disabled={!validDuration(duration, unit)}
                        onClick={() => { renewDrafts(); void suggest(duration, unit, true); }}>Suggest fresh timing</button>
                    </section>
                    <section className='signal-admin__step' aria-labelledby='signal-lab-trade-settings'>
                        <h3 id='signal-lab-trade-settings'>Trade settings</h3>
                        <div className='signal-admin__setting-group'>
                        <h4>Stake &amp; limits</h4>
                        <div className='premium-grid-2'>
                            {selectField('stakeMode', 'Stake mode', [['fixed', 'Fixed'], ['percentage', 'Balance percentage']])}
                            {settings.stakeMode === 'percentage' ? numberField('percentageStake', 'Balance percentage', '0.01') : numberField('baseStake', 'Basic stake', '0.01')}
                            {numberField('takeProfit', 'Take profit', '0.01')}{numberField('stopLoss', 'Stop loss', '0.01')}
                            {numberField('tradeLimit', 'Trade limit')}
                        </div>
                        </div>
                        <div className='signal-admin__setting-group'>
                        <h4>Money management</h4>
                        <div className='premium-grid-2'>
                            {selectField('mmType', 'Money management', [['none', 'None'], ['martingale', 'Martingale'], ['add', 'Add Fixed'],
                                ['percentage', 'Account %'], ['stake_list', 'Stake list'], ['compound_win', 'Compound Win + Stake'],
                                ['compound_loss', 'Compound Loss + Stake'], ['cwr', 'Compound with Recovery']])}
                            {numberField('mmParam', 'Multiplier / amount', '0.01')}
                            {selectField('activationTrigger', 'Apply on', [['', 'Always'], ['loss', 'Loss'], ['win', 'Win'], ['recovery_win', 'Recovery win'],
                                ['drawdown', 'Drawdown'], ['total_trades', 'Total trades'], ['profit_target', 'Profit target']])}
                            {numberField('activationCount', 'Apply after')}
                            {settings.mmType === 'stake_list' && <label className='premium-field'>Stake list
                                <input value={String(settings.stakeList ?? '')} onChange={e => updateSetting('stakeList', e.target.value)} />
                            </label>}
                            {settings.mmType === 'cwr' && <>
                                {selectField('cwrRecoveryMode', 'Recovery method', [['none', 'None'], ['martingale', 'Martingale'], ['add_fixed', 'Add Fixed'],
                                    ['percentage_balance', 'Account %']])}
                                {numberField('cwrRecoveryMultiplier', 'Recovery amount', '0.01')}
                            </>}
                        </div>
                        </div>
                        <div className='signal-admin__setting-group'>
                        <h4>Stake reset</h4>
                        <div className='premium-grid-2'>
                            {numberField('resetStakeCount', 'Reset to base stake after')}
                            <label className='premium-field'>Reset trigger
                                <select
                                    value={settings.resetStakeEnabled === false ? 'off' : String(settings.resetStakeTrigger ?? 'win')}
                                    onChange={e => {
                                        const trigger = e.target.value;
                                        setSettings(current => ({
                                            ...current,
                                            resetStakeEnabled: trigger !== 'off',
                                            ...(trigger === 'off' ? {} : { resetStakeTrigger: trigger }),
                                        }));
                                        renewDrafts();
                                    }}
                                >
                                    <option value='win'>Win</option>
                                    <option value='loss'>Loss</option>
                                    <option value='profit_gte'>Profit threshold</option>
                                    <option value='off'>Off</option>
                                </select>
                            </label>
                            {settings.resetStakeEnabled !== false && settings.resetStakeTrigger === 'profit_gte' && <>
                                {selectField('resetStakeProfitMode', 'Threshold basis', [['base_stake', 'Base stake'], ['custom', 'Custom']])}
                                {settings.resetStakeProfitMode === 'custom' && numberField('resetStakeProfitThreshold', 'Reset threshold', '0.01')}
                            </>}
                        </div>
                        </div>
                        <p className='premium-page__hint'>Tick speed: Normal</p>
                    </section>
                    <section className='signal-admin__step' aria-labelledby='signal-lab-preview-heading'>
                    <h3 id='signal-lab-preview-heading'>{editing ? 'Edit preview' : 'Signal preview'}</h3>
                    {previews.length === 0 && <p>Choose a market to create a preview.</p>}
                    {previews.map(item => (
                        <div key={item.symbol} className='premium-card signal-admin__preview'>
                            <h4>{selectedMarketLabel ?? item.symbol}</h4>
                            <p>{contractName(family)} · {direction === 'CALL' ? 'Rise' : 'Fall'} · {duration || 'No duration selected'} {duration && unit}</p>
                            <p>{timing.entry_at && timing.closes_at ? new Date(timing.entry_at).toLocaleString() + ' → ' + new Date(timing.closes_at).toLocaleString() : 'Set the entry and closing time.'}</p>
                            <button type='button' className='premium-btn premium-btn--primary'
                                disabled={busy || item.published || !validDuration(duration, unit) || !timing.entry_at || !timing.closes_at}
                                onClick={() => void write(item)}>
                                {editing ? 'Save changes' : item.published ? 'Published' : 'Publish this signal'}
                            </button>
                        </div>
                    ))}
                    </section>
                </fieldset>}
            {sections && (['published', 'expired', 'archived'] as const).map(view => {
                const list = sections[view];
                const published = view === 'published';
                const archived = view === 'archived';
                const page = archived ? archivedPage : published ? publishedPage : expiredPage;
                if (!list) return null;
                if (!list.signals.length && !list.has_more && page === 0) return null;
                const navigatePage = (next: number) => archived ? refresh(publishedPage, expiredPage, next)
                    : published ? refresh(next, expiredPage, archivedPage) : refresh(publishedPage, next, archivedPage);
                const title = archived ? 'Archived signals' : published ? 'Published signals' : 'Expired signals';
                return <section key={view} className='premium-card signal-admin__feed' aria-label={title}>
                    <h3>{title}</h3>
                    {list.signals.map(signal => (
                        <div key={signal.id} className='premium-card signal-admin__entry'>
                            <h4>{catalog?.markets.find(market => market.symbol === signal.market_symbol)?.label ?? signal.market_symbol} · {signal.direction === 'CALL' ? 'Rise' : 'Fall'}</h4>
                            <p>{archived ? 'Archived · expired' : published ? 'Open for enrollment until' : 'Expired'} · {new Date(signal.closes_at).toLocaleString()}</p>
                            <div className='signal-admin__actions'>
                            {published && <button type='button' className='premium-btn premium-btn--ghost' disabled={busy}
                                onClick={() => beginEdit(signal)}>Edit signal</button>}
                            {!published && !archived && <button type='button' className='premium-btn premium-btn--ghost' disabled={busy}
                                onClick={() => void archive(signal.id)}>Archive signal</button>}
                            {!published && <button type='button' className='premium-btn premium-btn--ghost' disabled={busy}
                                onClick={() => void permanentlyDelete(signal)}>Delete permanently</button>}
                            </div>
                        </div>
                    ))}
                    {(page > 0 || list.has_more) && <div className='signal-admin__actions'>
                    {page > 0 && <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => void navigatePage(page - 1)}>Previous page</button>}
                    {list.has_more && <button type='button' className='premium-btn premium-btn--ghost' disabled={busy} onClick={() => void navigatePage(page + 1)}>Next page</button>}
                    </div>}
                </section>;
            })}
        </section>
    );
}

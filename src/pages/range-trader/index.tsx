/**
 * Smart Traders Premium — Premium Range Trader (flagship module).
 * Card order is mandatory (MASTER BRIEF §2):
 *   1. Market & Contract Configuration
 *   2. Timeframe, Duration & Synchronization
 *   3. Unified Active Trades & Layer Manager
 *   4. Start / Stop / Force Sync Controls
 *   5. Trade Settings (penultimate)
 *   6. Premium Range Trader Journal (final)
 * Shared core logic lives in src/lib/range-trader (same engine as the
 * server) so the client preview and the backend decision agree by
 * construction. No gains or exact-fill promises anywhere in this UI.
 */
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { TSignal } from '../signals/types';
import { SIGNAL_CONTRACTS } from '@/utils/premium/signal-contracts';
import { ChevronDown, Clock3, Layers3, ListChecks, Play, Settings2, Square, SlidersHorizontal, TimerReset, Download, Trash2, Pencil } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import { useStore } from '@/hooks/useStore';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { localize } from '@deriv-com/translations';
import { premiumRequest } from '@/utils/premium/api';
import { generateDerivOAuthUrl, getDerivOAuthIssuedAt, isDerivOAuthExpired, setStoredOauthReturnPath } from '@/utils/deriv-oauth';
import '../../components/premium/premium.scss';
import './range-trader.scss';
import RangeActivityDrawer from './range-activity-drawer';
import RangeResaleQuote from './range-resale-quote';
import { GRID_PRESETS_SECONDS, RANGE_ACTIVATION_OPTIONS, RANGE_DEFAULT_SECONDS, RANGE_MIN_SECONDS, TERMINAL_SESSION_STATUSES, UNIT_MS, type RangeActivationTrigger, type DurationUnit, type MoneyManagementSystem, type RangeSessionStatus } from '@/lib/range-trader/types';
import { boundaryAfterMs, gridLabel, nextBoundaryMs, toUtcIso } from '@/lib/range-trader/clock';
import { planBridge, supportsDuration, type BrokerDurationCaps } from '@/lib/range-trader/force-sync';
import { normalizeContractFamilies } from '@/lib/range-trader/contract-catalog';

type TConnection = { id: string; loginid: string; is_virtual: boolean; currency: string | null; status: string; auth_method?: string; updated_at?: string };
type TWorkspaceSymbol = {
    underlying_symbol?: string;
    symbol?: string;
    underlying_symbol_name?: string;
    display_name?: string;
    market?: string;
    market_display_name?: string;
    exchange_is_open?: boolean | number;
    is_trading_suspended?: boolean | number;
};
type TMarket = { symbol: string; name: string; category: string; closed: boolean };
type TFamily = { contract_type: string; duration_ranges: { duration_unit: string; min: number; max: number }[] };
type TLayer = {
    id: string; session_id: string; seq: number; label: string; status: string; is_bridge: boolean;
    suppress_auto_replace: boolean; boundary_seconds: number; next_boundary_utc: string | null;
    trade_count: number; cumulative_pl: number; config: { symbol: string; contract_type: string; direction: string; loginid: string; account_kind: string; settings?: TLayerSettings | null };
};
type TLayerSettings = {
    duration_value: number; duration_unit: string; base_stake: number;
    money_management?: { system: string; parameter: number; activation?: { trigger: string; threshold: number } } | null;
    max_trades: number; stop_loss: number | null; take_profit: number | null;
    max_recovery_rounds?: number; recovery_enabled?: boolean; recovery_multiplier?: number;
    settings_revision: number;
};
type TContract = {
    id: string; layer_id: string; broker_contract_id: string; symbol: string; contract_type: string;
    stake: number; payout: number | null; purchase_time_utc: string | null; expiry_time_utc: string | null;
    status: string; profit: number | null;
};
type TSession = {
    id: string; name: string; status: RangeSessionStatus; account_kind: string; loginid: string; currency: string;
    trade_count: number; win_count: number; loss_count: number; cumulative_pl: number;
    strategy: Record<string, unknown>; generation: number; stop_reason: string | null; last_error: string | null;
};
type TJournalEntry = {
    id: string; session_id: string; kind: string; at_utc: string; symbol: string | null;
    planned_entry_utc: string | null; actual_entry_utc: string | null; planned_settlement_utc: string | null;
    actual_settlement_utc: string | null; drift_ms: number | null; amount: number | null; profit: number | null; detail: Record<string, unknown> | null;
};

const money = (v: number | null | undefined, currency?: string | null) => {
    if (v == null) return '—';
    const f = Number(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return currency ? `${f} ${currency}` : f;
};
const signed = (v: number | null | undefined) => (v == null ? '' : v > 0 ? 'pl-positive' : v < 0 ? 'pl-negative' : '');
const localTime = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { hour12: false }) : '—');
const shortLocal = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(undefined, { hour12: false }) : '—');

const PRESETS = GRID_PRESETS_SECONDS.map((s) => ({ value: s, label: gridLabel(s) }));
const DURATION_UNITS = [
    ['m', 'Minutes'],
    ['s', 'Seconds'],
    ['h', 'Hours'],
    ['d', 'Days'],
] as const;

const MONEY_MANAGEMENT = [
    ['none', 'None'],
    ['martingale', 'Martingale'],
    ['add', 'Add Fixed'],
    ['percentage', 'Account %'],
    ['compound_win', 'Compound Win + Stake'],
    ['compound_loss', 'Compound Loss + Stake'],
] as const;

const DEADLINE_SECONDS = { minutes: 60, hours: 3600, days: 86400 } as const;

type RangeContractGroup = { id: string; label: string; barrier?: 'price' | 'digit'; dualBarrier?: boolean; sides: ReadonlyArray<{ code: string; direction: string; label: string }> };
const CONTRACT_GROUPS: ReadonlyArray<RangeContractGroup> = [
    { id: 'rise_fall', label: 'Rise/Fall', sides: [
        { code: 'CALL', direction: 'call', label: 'Rise' },
        { code: 'PUT', direction: 'put', label: 'Fall' },
    ] },
    { id: 'rise_fall_equal', label: 'Rise/Fall (Allow Equals)', sides: [
        { code: 'CALLE', direction: 'call', label: 'Rise or Equal' },
        { code: 'PUTE', direction: 'put', label: 'Fall or Equal' },
    ] },
    { id: 'higher_lower', label: 'Higher/Lower', barrier: 'price', sides: [
        { code: 'HIGHER', direction: 'higher', label: 'Higher' },
        { code: 'LOWER', direction: 'lower', label: 'Lower' },
    ] },
    { id: 'over_under', label: 'Over/Under', barrier: 'digit', sides: [
        { code: 'DIGITOVER', direction: 'over', label: 'Over' },
        { code: 'DIGITUNDER', direction: 'under', label: 'Under' },
    ] },
    { id: 'even_odd', label: 'Even/Odd', sides: [
        { code: 'DIGITEVEN', direction: 'even', label: 'Even' },
        { code: 'DIGITODD', direction: 'odd', label: 'Odd' },
    ] },
    { id: 'match_differs', label: 'Match/Differs', barrier: 'digit', sides: [
        { code: 'DIGITMATCH', direction: 'match', label: 'Match' },
        { code: 'DIGITDIFF', direction: 'differs', label: 'Differs' },
    ] },
    ...SIGNAL_CONTRACTS.filter(contract => !['rise_fall', 'higher_lower'].includes(contract.value)).map(contract => ({
        id: contract.value,
        label: contract.label,
        barrier: contract.barrier ? 'price' as const : undefined,
        dualBarrier: contract.barrier2,
        sides: (['call', 'put'] as const).map(direction => ({
            code: contract.codes[direction], direction, label: contract.labels[direction],
        })),
    })),
];

/* ------------------------------------------------------------------ */
/* Card shell                                                          */
/* ------------------------------------------------------------------ */
const RangeCard = ({ title, icon, hint, children, focusTrade }: {
    title: string;
    icon: React.ReactNode;
    hint: string;
    children: React.ReactNode;
    focusTrade?: { id: string } | null;
}) => {
    const bodyId = useId();
    const hintId = useId();
    const [expanded, setExpanded] = useState(true);
    const [hintOpen, setHintOpen] = useState(false);
    useEffect(() => {
        if (!focusTrade) return;
        setExpanded(true);
    }, [focusTrade]);
    useEffect(() => {
        if (!focusTrade || !expanded) return;
        const frame = requestAnimationFrame(() => {
            const row = document.getElementById(`range-contract-${focusTrade.id}`);
            row?.scrollIntoView({ block: 'center', inline: 'nearest' });
            row?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(frame);
    }, [focusTrade, expanded]);
    return (
        <section className='range-card' aria-label={title}>
            <div className='range-card__header'>
                <h3 className='range-card__title'>
                    <button type='button' className='range-card__head' aria-expanded={expanded} aria-controls={bodyId} onClick={() => setExpanded(previous => !previous)}>
                        <span className='range-card__icon' aria-hidden='true'>{icon}</span>
                        {title}
                        <ChevronDown className='range-card__chevron' size={16} aria-hidden='true' />
                    </button>
                </h3>
                <button
                    type='button'
                    className='range-card__help'
                    aria-label={localize('Help for {{card}}', { card: title })}
                    aria-expanded={hintOpen}
                    aria-controls={hintId}
                    onClick={() => setHintOpen(previous => !previous)}
                >
                    ?
                </button>
            </div>
            <p id={hintId} className='range-card__hint' hidden={!hintOpen}>{hint}</p>
            <div id={bodyId} className='range-card__body' hidden={!expanded}>{children}</div>
        </section>
    );
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
    <label className='range-field'>
        <span className='range-field__label'>{label}</span>
        {children}
    </label>
);

const Chip = ({ tone, children }: { tone: string; children: React.ReactNode }) => (
    <span className={`premium-chip premium-chip--${tone}`}>{children}</span>
);

/* ================================================================== */
/* Page                                                               */
/* ================================================================== */
const RANGE_RECONNECT_ACCOUNT = 'premium_range_reconnect_account';

const RangeTraderPage = () => {
    const { client, run_panel } = useStore();
    const location = useLocation();
    const navigate = useNavigate();
    const query = new URLSearchParams(location.search);
    const signalId = query.get('signal');
    const requestedSessionId = query.get('range_session');
    const requestedContractId = query.get('range_contract');
    const [sessionsLoaded, setSessionsLoaded] = useState(false);
    const [signalDraft, setSignalDraft] = useState<TSignal | null>(null);
    const [signalLoadError, setSignalLoadError] = useState('');
    const [automaticSignalGrid, setAutomaticSignalGrid] = useState(true);
    const selectedLoginId = client.loginid;
    const isPractice = Boolean(client.is_virtual);
    /* connections + catalog */
    const [connections, setConnections] = useState<TConnection[]>([]);
    const connection = connections.find(item => item.loginid === selectedLoginId && item.is_virtual === isPractice);
    const connectionId = connection?.id ?? '';
    const connectionNeedsRefresh = connection?.auth_method === 'oauth' && Boolean(connection.updated_at) &&
        getDerivOAuthIssuedAt() > Date.parse(connection.updated_at!);
    const [markets, setMarkets] = useState<TMarket[]>([]);
    const [marketRetry, setMarketRetry] = useState(0);
    const [marketsUnavailable, setMarketsUnavailable] = useState(false);
    const marketGroups = useMemo(() => {
        const groups = new Map<string, TMarket[]>();
        for (const market of markets) {
            const group = groups.get(market.category) ?? [];
            group.push(market);
            groups.set(market.category, group);
        }
        return [...groups.entries()].sort(([left], [right]) => left.localeCompare(right));
    }, [markets]);
    const [catalog, setCatalog] = useState<{ symbol: string; families: TFamily[]; error?: string } | null>(null);
    const [symbol, setSymbol] = useState('R_100');
    const [contractGroup, setContractGroup] = useState('rise_fall');
    const [contractCode, setContractCode] = useState('CALL');
    const [barrier, setBarrier] = useState('');
    const [barrier2, setBarrier2] = useState('');
    const currentCatalog = catalog?.symbol === symbol ? catalog : null;
    const contractOptions = CONTRACT_GROUPS.map(group => ({
        ...group,
        sides: group.sides.filter(side => currentCatalog?.families.some(
            family => family.contract_type === side.code && family.duration_ranges.length > 0
        )),
    })).filter(group => group.sides.length > 0);
    const selectedGroup = contractOptions.find(group => group.id === contractGroup);
    const selectedSide = selectedGroup?.sides.find(side => side.code === contractCode) ??
        (!signalId || !contractCode ? selectedGroup?.sides[0] : undefined);
    const barrierType = selectedGroup && 'barrier' in selectedGroup ? selectedGroup.barrier : null;
    const barrierValid = (!barrierType || (barrierType === 'digit' ? /^\d$/ : /^[+-]?\d+(?:\.\d+)?$/).test(barrier.trim())) &&
        (!selectedGroup?.dualBarrier || (/^[+-]?\d+(?:\.\d+)?$/.test(barrier2.trim()) && Number(barrier) > Number(barrier2)));

    /* card 2 — grid + duration */
    const [selectedGridSeconds, setGridSeconds] = useState(RANGE_DEFAULT_SECONDS);
    const minimumSeconds = RANGE_MIN_SECONDS;
    const [durationValue, setDurationValue] = useState(RANGE_DEFAULT_SECONDS / 60);
    const [durationUnit, setDurationUnit] = useState<DurationUnit>('m');
    const contractSeconds = durationValue * UNIT_MS[durationUnit] / 1000;
    const gridSeconds = Math.max(signalId && automaticSignalGrid ? contractSeconds : selectedGridSeconds, minimumSeconds);
    const [nowMs, setNowMs] = useState(Date.now());

    /* card 5 — settings */
    const [baseStake, setBaseStake] = useState('1');
    const [maxStake, setMaxStake] = useState('5');
    const [maxExposure, setMaxExposure] = useState('10');
    const [maxLayers, setMaxLayers] = useState('3');
    const [maxTrades, setMaxTrades] = useState('20');
    const [takeProfit, setTakeProfit] = useState('');
    const [stopLoss, setStopLoss] = useState('');
    const [management, setManagement] = useState<MoneyManagementSystem>('none');
    const [activation, setActivation] = useState<RangeActivationTrigger>('loss');
    const [activationThreshold, setActivationThreshold] = useState('1');
    const activationIsAmount = activation === 'drawdown' || activation === 'profit_target';
    const triggerValue = Number(activationThreshold);
    const activationValid = activationIsAmount ? Number.isFinite(triggerValue) && triggerValue >= 0.01
        : Number.isSafeInteger(triggerValue) && triggerValue >= 1;
    const [recoveryRounds, setRecoveryRounds] = useState('2');
    const [multiplier, setMultiplier] = useState('2');
    const [fixedAmount, setFixedAmount] = useState('1');
    const [balancePercent, setBalancePercent] = useState('1');
    const parameter = management === 'martingale' ? Number(multiplier)
        : management === 'add' ? Number(fixedAmount)
        : management === 'percentage' ? Number(balancePercent)
        : 0;
    const adjustsAfterSettlement = management !== 'none';
    const managementValid = (management !== 'martingale' || (parameter >= 1 && parameter <= 5)) &&
        (management !== 'add' || (Number.isFinite(parameter) && parameter > 0)) &&
        (management !== 'percentage' || (parameter > 0 && parameter <= 100)) &&
        (!adjustsAfterSettlement || (activationValid && Number.isInteger(Number(recoveryRounds)) && Number(recoveryRounds) >= 1 && Number(recoveryRounds) <= 8));
    const [deadlineAmount, setDeadlineAmount] = useState('');
    const [deadlineUnit, setDeadlineUnit] = useState<keyof typeof DEADLINE_SECONDS>('minutes');
    const deadlineSeconds = deadlineAmount.trim() ? Number(deadlineAmount) * DEADLINE_SECONDS[deadlineUnit] : null;
    const deadlineValid = deadlineSeconds === null || (
        Number.isSafeInteger(Number(deadlineAmount)) && deadlineSeconds > 0 &&
        Number.isFinite(new Date(nowMs + deadlineSeconds * 1000).getTime())
    );

    /* runtime state */
    const [sessions, setSessions] = useState<Array<{ session: TSession; layers: TLayer[]; open_contracts: TContract[] }>>([]);
    const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
    const [journal, setJournal] = useState<TJournalEntry[]>([]);
    const [displayBaseline, setDisplayBaseline] = useState<string | null>(null);
    const [selectedContracts, setSelectedContracts] = useState<Set<string>>(new Set());
    const [selectedJournal, setSelectedJournal] = useState<Set<string>>(new Set());
    const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [stoppingLayerId, setStoppingLayerId] = useState<string | null>(null);
    const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
    // Compact layer editor (§5) — populated from the layer's saved settings
    // snapshot, falling back to session defaults for legacy layers.
    const [editorDuration, setEditorDuration] = useState('15');
    const [editorUnit, setEditorUnit] = useState<DurationUnit>('m');
    const [editorStake, setEditorStake] = useState('1');
    const [editorManagement, setEditorManagement] = useState<MoneyManagementSystem>('none');
    const [editorParameterInput, setEditorParameterInput] = useState('1');
    const [editorActivation, setEditorActivation] = useState<RangeActivationTrigger>('loss');
    const [editorThreshold, setEditorThreshold] = useState('1');
    const [editorAdjusts, setEditorAdjusts] = useState(false);
    const [editorMaxTrades, setEditorMaxTrades] = useState('0');
    const [editorStopLoss, setEditorStopLoss] = useState('');
    const [editorTakeProfit, setEditorTakeProfit] = useState('');
    const editorParameter = editorManagement === 'martingale' || editorManagement === 'add' || editorManagement === 'percentage'
        ? Number(editorParameterInput) : 0;
    const editorManagementValid = (editorManagement !== 'martingale' || (editorParameter >= 1 && editorParameter <= 5)) &&
        (editorManagement !== 'add' || (Number.isFinite(editorParameter) && editorParameter > 0)) &&
        (editorManagement !== 'percentage' || (editorParameter > 0 && editorParameter <= 100)) &&
        (!editorAdjusts || Number(editorThreshold) > 0);
    useEffect(() => {
        setSignalDraft(null);
        setSignalLoadError('');
        if (!signalId) return;
        let active = true;
        void premiumRequest<{ signal: TSignal }>('/signals', { query: { id: signalId } }).then(response => {
            if (!active) return;
            const next = response.data?.signal;
            const contract = next && SIGNAL_CONTRACTS.find(item => item.value === next.contract_category);
            if (!response.ok || !next || !contract || !['live', 'scheduled'].includes(next.status)) {
                setSignalLoadError(response.error || localize('This signal is unavailable for setup.'));
                return;
            }
            setSymbol(next.symbol);
            setContractGroup(contract.value);
            setContractCode(contract.codes[next.direction as 'call' | 'put']);
            setBarrier(next.barrier || '');
            setBarrier2(next.barrier2 || '');
            setDurationValue(next.duration.value);
            setDurationUnit(next.duration.unit as DurationUnit);
            setGridSeconds(next.schedule.candle_seconds ?? next.duration.value * UNIT_MS[next.duration.unit as DurationUnit] / 1000);
            setAutomaticSignalGrid(true);
            setBaseStake('');
            setMaxStake('');
            setMaxExposure('');
            setDeadlineAmount('');
            setManagement(next.risk_guidance.progression_type);
            setMaxTrades(String(next.risk_guidance.suggested_max_attempts ?? 1));
            setRecoveryRounds(String(next.risk_guidance.max_recovery_attempts));
            setSignalDraft(next);
        });
        return () => { active = false; };
    }, [signalId]);

    const signalActivation = signalDraft ? Date.parse(signalDraft.schedule.entry_window_start) : 0;
    const signalExpiry = signalDraft ? Date.parse(signalDraft.schedule.expires_at) : Infinity;
    const validSignalGrid = Number.isSafeInteger(gridSeconds) && gridSeconds <= 365 * 86400;
    const signalEntryEnd = signalDraft ? Date.parse(signalDraft.schedule.entry_window_end) : Infinity;
    const signalStartBlocked = Boolean(signalId && (!signalDraft || signalDraft.id !== signalId ||
        nowMs < signalActivation || nowMs >= signalExpiry || !validSignalGrid ||
        !(Number(baseStake) >= 0.35) ||
        !(Number(maxStake) >= Number(baseStake)) || !(Number(maxExposure) >= Number(baseStake))));

    const [reconnectRequired, setReconnectRequired] = useState(false);
    useEffect(() => setReconnectRequired(false), [selectedLoginId]);

    const accountSessions = sessions.filter(({ session }) => session.loginid === selectedLoginId &&
        session.account_kind === (isPractice ? 'practice' : 'live'));
    const accountRunning = accountSessions.find(({ session }) =>
        !TERMINAL_SESSION_STATUSES.has(session.status));
    const active = requestedSessionId
        ? accountSessions.find(({ session }) => session.id === requestedSessionId) ?? null
        : accountRunning ?? accountSessions.find(({ session }) => session.id === activeSessionId) ?? accountSessions[0] ?? null;
    const requestedTradeIsOpen = Boolean(requestedContractId &&
        active?.open_contracts.some(contract => contract.id === requestedContractId));
    const focusedTrade = useMemo(() => requestedContractId && requestedTradeIsOpen ? { id: requestedContractId } : null,
        [requestedContractId, requestedTradeIsOpen]);
    const canExtendSession = Boolean(connectionId && active && active.session.loginid === selectedLoginId &&
        active.session.account_kind === (isPractice ? 'practice' : 'live') &&
        !TERMINAL_SESSION_STATUSES.has(active.session.status) && active.session.status !== 'stop_requested');

    const notify = (tone: 'info' | 'error', text: string) => setMessage({ tone, text });

    const editingLayer = active?.layers.find(l => l.id === editingLayerId) ?? null;
    const editingLayerRevision = editingLayer?.config.settings?.settings_revision ?? null;
    const openLayerEditor = (l: TLayer) => {
        setEditingLayerId(l.id);
        const s = l.config.settings;
        const sessionStrategy = active?.session.strategy as Record<string, unknown> | undefined;
        setEditorDuration(String(s?.duration_value ?? (Number(sessionStrategy?.duration_value) || 15)));
        setEditorUnit((s?.duration_unit ?? 'm') as DurationUnit);
        setEditorStake(String(s?.base_stake ?? (Number(sessionStrategy?.base_stake) || 1)));
        setEditorManagement((s?.money_management?.system ?? 'none') as MoneyManagementSystem);
        setEditorParameterInput(String(s?.money_management?.parameter ?? 1));
        setEditorAdjusts(Boolean(s?.money_management?.activation));
        setEditorActivation((s?.money_management?.activation?.trigger ?? 'loss') as RangeActivationTrigger);
        setEditorThreshold(String(s?.money_management?.activation?.threshold ?? 1));
        setEditorMaxTrades(String(s?.max_trades ?? 0));
        setEditorStopLoss(s?.stop_loss ? String(s.stop_loss) : '');
        setEditorTakeProfit(s?.take_profit ? String(s.take_profit) : '');
    };


    /* -------- data loading -------- */
    const loadConnections = useCallback(async () => {
        const res = await premiumRequest<{ connections: TConnection[] }>('/connections');
        const list = (res.data && (res.data.connections as TConnection[])) || [];
        setConnections(list.filter((c) => c.status === 'active'));
    }, []);

    const reconnectDeriv = async () => {
        setStoredOauthReturnPath(window.location.pathname + window.location.search + window.location.hash);
        try {
            const url = await generateDerivOAuthUrl();
            sessionStorage.setItem(RANGE_RECONNECT_ACCOUNT, JSON.stringify([selectedLoginId, isPractice, getDerivOAuthIssuedAt()]));
            window.location.assign(url);
        } catch {
            notify('error', localize('Could not open Deriv sign-in. Try again.'));
        }
    };

    const linkSelectedAccount = async () => {
        const token = selectedLoginId && client.getToken(selectedLoginId);
        if (!token || isDerivOAuthExpired()) {
            setReconnectRequired(true);
            notify('error', localize('Reconnect to Deriv to authorize the selected account.'));
            return null;
        }
        const res = await premiumRequest<{ connection: TConnection }>('/connections', {
            method: 'POST',
            body: { api_token: token, loginid: selectedLoginId, auth_method: 'oauth', practice_only: isPractice },
        });
        if (!res.ok || !res.data?.connection || res.data.connection.loginid !== selectedLoginId ||
            res.data.connection.is_virtual !== isPractice) {
            if (res.status === 401) setReconnectRequired(true);
            notify('error', res.error || localize('Could not connect the selected Deriv account.'));
            return null;
        }
        setReconnectRequired(false);
        await loadConnections();
        return res.data.connection.id;
    };

    // Complete an explicit reconnect on OAuth return, even for an already-scheduled session.
    // Consume once before linking so a rerender cannot replay the request or a trade.
    const issuedAt = getDerivOAuthIssuedAt();
    useEffect(() => {
        const pending = sessionStorage.getItem(RANGE_RECONNECT_ACCOUNT);
        if (!pending || !selectedLoginId || !issuedAt) return;
        let expected;
        try {
            expected = JSON.parse(pending);
        } catch {
            sessionStorage.removeItem(RANGE_RECONNECT_ACCOUNT);
            return;
        }
        if (!Array.isArray(expected) || expected[0] !== selectedLoginId || expected[1] !== isPractice ||
            issuedAt <= expected[2] || !client.getToken(selectedLoginId)) return;
        sessionStorage.removeItem(RANGE_RECONNECT_ACCOUNT);
        void linkSelectedAccount().then(id => {
            if (id) notify('info', localize('Deriv account reconnected.'));
            else setReconnectRequired(true);
        });
    }, [selectedLoginId, isPractice, issuedAt, client, linkSelectedAccount]);

    const connectAccount = async () => {
        setBusy(true);
        try {
            if (await linkSelectedAccount()) notify('info', localize('Deriv account linked.'));
        } finally {
            setBusy(false);
        }
    };

    const loadSessions = useCallback(async () => {
        const res = await premiumRequest<{ sessions: Array<{ session: TSession; layers: TLayer[]; open_contracts: TContract[] }> }>('/range', {
            query: { op: 'sessions' },
        });
        if (res.ok && res.data) {
            setSessions(res.data.sessions || []);
            setSessionsLoaded(true);
        } else if (res.error) notify('error', res.error);
    }, []);

    const loadJournal = useCallback(async () => {
        const res = await premiumRequest<{ entries: TJournalEntry[] }>('/range', { query: { op: 'journal' } });
        if (res.ok && res.data) setJournal(res.data.entries || []);
    }, []);

    // §6: scoped display Reset — clears the visible Range Summary,
    // Transactions and Journal for this account via a persisted server
    // baseline; polling cannot repopulate cleared history, open positions
    // stay visible, and broker records/risk counters are untouched.
    const resetRangeDisplay = async () => {
        if (!(await guard())) return;
        try {
            const res = await premiumRequest<{ reset?: boolean; baseline?: string }>('/range', { method: 'POST', body: { op: 'reset_display' } });
            if (!res.ok || !res.data?.reset || !res.data.baseline) {
                notify('error', res.error || localize('Reset failed.'));
                return;
            }
            setDisplayBaseline(res.data.baseline);
            setJournal([]);
            notify('info', localize('Range display reset. Events after this point appear normally; open positions stay visible.'));
            await Promise.all([loadSessions(), loadJournal()]);
        } finally {
            setBusy(false);
        }
    };

    const refreshActivity = useCallback(async () => {
        await Promise.all([loadSessions(), loadJournal()]);
    }, [loadSessions, loadJournal]);

    useEffect(() => {
        void loadConnections();
        void refreshActivity();
        const clock = setInterval(() => setNowMs(Date.now()), 1000);
        const refresh = setInterval(() => void refreshActivity(), 30000);
        return () => {
            clearInterval(clock);
            clearInterval(refresh);
        };
    }, [loadConnections, refreshActivity]);

    useEffect(() => {
        let current = true;
        void (async () => {
            if (api_base.active_symbols_promise) await api_base.active_symbols_promise.catch(() => undefined);
            if (!current) return;
            try {
                if (!api_base.active_symbols.length || marketRetry > 0) await api_base.getActiveSymbols();
            } catch {
                if (current) setMarketsUnavailable(true);
                return;
            }
            if (!current) return;

            const marketsBySymbol = new Map<string, TMarket>();
            for (const record of api_base.active_symbols as TWorkspaceSymbol[]) {
                const code = record.underlying_symbol || record.symbol;
                if (!code) continue;
                marketsBySymbol.set(code, {
                    symbol: code,
                    name: record.underlying_symbol_name || record.display_name || code,
                    category: record.market_display_name || record.market || localize('Other markets'),
                    closed: record.exchange_is_open === 0 || record.exchange_is_open === false || Boolean(record.is_trading_suspended),
                });
            }
            const options = [...marketsBySymbol.values()].sort((left, right) => left.name.localeCompare(right.name, undefined, { numeric: true }));
            setMarkets(options);
            setMarketsUnavailable(options.length === 0);
            if (options.length && !signalId) {
                setSymbol(previous => marketsBySymbol.has(previous) ? previous : (options.find(option => !option.closed) ?? options[0]).symbol);
            }
        })();
        return () => { current = false; };
    }, [selectedLoginId, marketRetry, signalId]);

    useEffect(() => {
        if (!symbol || !markets.length) return;
        let current = true;
        void (async () => {
            try {
                const response = await api_base.api?.send({ contracts_for: symbol });
                if (!current) return;
                if (!response?.contracts_for || response.error?.code) throw new Error(localize('Contract types are unavailable for this market.'));
                setCatalog({ symbol, families: normalizeContractFamilies(response.contracts_for.available) });
            } catch {
                if (current) setCatalog({ symbol, families: [], error: localize('Market contract data is unavailable. Select another market or try again.') });
            }
        })();
        return () => { current = false; };
    }, [symbol, markets.length, selectedLoginId, marketRetry]);

    /* -------- derived scheduling preview (shared core, client side) -------- */
    const boundary = useMemo(() => signalId && validSignalGrid
        ? nextBoundaryMs(Math.max(nowMs + 1, signalActivation), gridSeconds)
        : nextBoundaryMs(nowMs, validSignalGrid ? gridSeconds : minimumSeconds), [nowMs, gridSeconds, signalActivation, signalId, validSignalGrid, minimumSeconds]);
    const msToBoundary = boundary - nowMs;
    const chosenFamily = currentCatalog?.families.find(family => family.contract_type === selectedSide?.code) ?? null;
    const caps = useMemo(() => {
        const result: Partial<Record<DurationUnit, BrokerDurationCaps>> = {};
        for (const unit of ['s', 'm', 'h', 'd'] as const) {
            const ranges = chosenFamily?.duration_ranges.filter(range => range.duration_unit === unit) ?? [];
            if (!ranges.length) continue;
            result[unit] = { unit, min: Math.min(...ranges.map(range => range.min)), max: Math.max(...ranges.map(range => range.max)), ranges };
        }
        return result;
    }, [chosenFamily]);
    const durationSupported = supportsDuration(caps[durationUnit], durationValue);
    const durationAllowed = durationSupported && durationValue * UNIT_MS[durationUnit] / 1000 >= minimumSeconds;
    const tradeSelection = selectedSide && barrierValid && durationAllowed ? {
        symbol,
        contract_type: selectedSide.code,
        direction: selectedSide.direction,
        barrier: barrierType ? barrier.trim() : null,
        ...(selectedGroup?.dualBarrier ? { barrier2: barrier2.trim() } : {}),
        // §3: the layer snapshots THIS form — its own term, stake and money
        // management govern its purchases instead of inheriting the
        // session's. An explicitly chosen five minutes stays five minutes.
        settings: {
            duration_value: Number(durationValue),
            duration_unit: durationUnit,
            base_stake: Number(baseStake) || 0,
            money_management: {
                system: management,
                parameter,
                ...(adjustsAfterSettlement && activationValid ? { activation: { trigger: activation, threshold: triggerValue } } : {}),
            },
            max_trades: Number(maxTrades) || 0,
            stop_loss: stopLoss ? Number(stopLoss) : null,
            take_profit: takeProfit ? Number(takeProfit) : null,
        },
    } : null;

    const bridgePreview = useMemo(() => {
        return planBridge({
            preferImmediate: true,
            nowMs,
            boundaryMs: boundary,
            supportedUnits: (['m', 'h', 'd', 's'] as const).filter(unit => caps[unit]),
            caps,
            executionLatencyMs: 700,
            alignmentToleranceMs: 5000,
        });
    }, [nowMs, boundary, caps]);

    /* -------- commands -------- */
    const guard = async (): Promise<boolean> => {
        if (busy) return false;
        setBusy(true);
        return true;
    };

    const signalCandleBlocked = Boolean(signalId && validSignalGrid &&
        boundaryAfterMs(nowMs, gridSeconds) >= Math.min(signalExpiry, signalEntryEnd));
    const startSession = async (entryMode: 'candle' | 'now' = 'candle') => {
        if (requestedSessionId || !selectedLoginId || !tradeSelection || !deadlineValid || !managementValid || accountRunning || signalStartBlocked || (entryMode === 'candle' && signalCandleBlocked) || !(await guard())) return;
        run_panel.setActiveTabIndex(0);
        run_panel.toggleDrawer(true);
        setMessage(null);
        try {
            if (connection?.auth_method !== 'api_token' && isDerivOAuthExpired()) {
                setReconnectRequired(true);
                notify('error', localize('Your Deriv sign-in has expired. Reconnect, then press Start again.'));
                return;
            }
            const id = connectionNeedsRefresh ? await linkSelectedAccount() : connectionId || await linkSelectedAccount();
            if (!id || client.loginid !== selectedLoginId) return;
            const start = (id: string) => premiumRequest<{ session?: TSession; note?: string; code?: string }>('/range', {
                method: 'POST',
                body: {
                    op: 'start',
                    ...(signalDraft ? { signal_id: signalDraft.id, signal_version: signalDraft.version, signal_entry_mode: entryMode } : {}),
                    name: `Range ${gridLabel(gridSeconds)} ${symbol}`,
                    deriv_connection_id: id,
                    deadline_after_seconds: deadlineSeconds,
                    strategy: {
                        duration_value: Number(durationValue),
                        duration_unit: durationUnit,
                        grid_seconds: gridSeconds,
                        base_stake: Number(baseStake) || 0,
                        max_stake: Number(maxStake) || 0,
                        max_layer_stake: Number(maxStake) || 0,
                        max_open_exposure: Number(maxExposure) || 0,
                        max_daily_loss: Number(maxExposure) || 0,
                        max_trades_per_session: Number(maxTrades) || 20,
                        max_layers: Number(maxLayers) || 3,
                        max_recovery_rounds: Number(recoveryRounds) || 0,
                        money_management: {
                            system: management,
                            parameter,
                            activation: adjustsAfterSettlement ? { trigger: activation, threshold: triggerValue } : undefined,
                        },
                        take_profit: takeProfit ? Number(takeProfit) : null,
                        stop_loss: stopLoss ? Number(stopLoss) : null,
                        allow_sub_15m_supervised: false,
                    },
                    layers: [tradeSelection],
                },
            });
            let res = await start(id);
            const canRefresh = res.data?.code === 'DERIV_REAUTH_REQUIRED' ||
                res.data?.code === 'DERIV_CONNECTION_RELINK_REQUIRED';
            if (connectionId && connection?.auth_method !== 'api_token' && canRefresh) {
                const relinked = await linkSelectedAccount();
                if (!relinked || client.loginid !== selectedLoginId) return;
                res = await start(relinked);
            }
            if (res.data?.code === 'DERIV_REAUTH_REQUIRED' || res.data?.code === 'DERIV_CONNECTION_RELINK_REQUIRED') {
                setReconnectRequired(true);
            }
            if (res.ok && res.data?.session) {
                setReconnectRequired(false);
                setActiveSessionId(res.data.session.id);
                notify('info', res.data.note || 'Session armed on the UTC grid.');
                await Promise.all([loadSessions(), loadJournal()]);
            } else notify('error', res.error || 'Could not start the session');
        } finally {
            setBusy(false);
        }
    };

    const stopSession = async () => {
        const target = active;
        if (!target || !(await guard())) return;
        try {
            const res = await premiumRequest<{ stopped?: boolean; reason?: string }>('/range', { method: 'POST', body: { op: 'stop', session_id: target.session.id } });
            if (res.ok && res.data?.stopped) notify('info', 'Stop accepted — no further purchases; open contracts keep reconciling until their outcome is known.');
            else if (res.ok) notify('error', res.data?.reason
                ? localize('Stop not applied: ') + res.data.reason
                : localize('Stop not applied — this session is already stopped or is not active.'));
            else notify('error', res.error || 'Stop failed');
            await loadSessions();
        } finally {
            setBusy(false);
        }
    };

    const canForceSync = (layer: TLayer) => Boolean(canExtendSession &&
        active?.session.status !== 'buy_outcome_unknown' && !layer.suppress_auto_replace &&
        layer.status === 'waiting_boundary' && !active?.open_contracts.some(contract => contract.layer_id === layer.id));
    const defaultSyncLayer = active?.layers.find(canForceSync);

    const forceSync = async (layer: TLayer) => {
        const target = active;
        if (!target || busy) return;
        run_panel.setActiveTabIndex(0);
        run_panel.toggleDrawer(true);
        setMessage(null);
        // Surface the actual blocking reason instead of leaving the button
        // silently disabled.
        if (!canExtendSession) {
            if (!connectionId) {
                setReconnectRequired(true);
                notify('error', localize('Reconnect this Deriv account before using Force Sync.'));
            }
            else notify('error', localize('This session cannot accept a Force Sync entry in its current state.'));
            return;
        }
        if (!canForceSync(layer)) {
            if (layer.suppress_auto_replace) notify('error', localize('This layer was stopped or sold — Force Sync is unavailable.'));
            else if (layer.status !== 'waiting_boundary') notify('error', localize('Force Sync needs a layer waiting for its boundary.'));
            else notify('error', localize('Settle or stop the open contract on this layer before Force Sync.'));
            return;
        }
        if (!(await guard())) return;
        try {
            if (connectionNeedsRefresh && !await linkSelectedAccount()) return;
            if (client.loginid !== selectedLoginId) return;
            const submit = () => premiumRequest<{ code?: string; queued?: boolean; planned: boolean; reason: string; waitMs: number; durationUnits: number; unit: string }>('/range', {
                method: 'POST',
                body: { op: 'force_sync', session_id: target.session.id, layer_id: layer.id },
            });
            let res = await submit();
            // Only this explicit pre-queue rejection is safe to retry.
            if (res.data?.code === 'DERIV_CONNECTION_RELINK_REQUIRED' && connection?.auth_method !== 'api_token') {
                if (client.loginid !== selectedLoginId || !await linkSelectedAccount() || client.loginid !== selectedLoginId) return;
                res = await submit();
            }
            if (res.data?.code === 'DERIV_CONNECTION_RELINK_REQUIRED' || res.data?.code === 'DERIV_REAUTH_REQUIRED') {
                setReconnectRequired(true);
            }
            if (res.ok && res.data) {
                notify(
                    'info',
                    res.data.queued ? localize('Force Sync sent. Check the Journal for the entry result.')
                        : res.data.planned
                        ? `Bridge planned: wait ${Math.round(res.data.waitMs / 1000)}s, then a ${res.data.durationUnits}${res.data.unit} contract to land on the boundary.`
                        : `Bridge skipped: ${res.data.reason}`
                );
                await Promise.all([loadSessions(), loadJournal()]);
            } else notify('error', res.error || 'Force Sync failed');
        } finally {
            setBusy(false);
        }
    };

    const addLayer = async () => {
        const target = active;
        if (!target || !(await guard())) return;
        // Surface the actual blocking reason instead of leaving the button
        // silently disabled.
        if (!canExtendSession) {
            if (!connectionId) notify('error', localize('Reconnect this Deriv account to add a layer to this session.'));
            else notify('error', localize('This session cannot accept a layer in its current state.'));
            return;
        }
        if (!tradeSelection) {
            notify('error', localize('Select a market and contract direction first — the new layer runs its own copy of that selection.'));
            return;
        }
        try {
            const res = await premiumRequest<{ layer?: TLayer; scheduler_armed?: boolean }>('/range', {
                method: 'POST',
                body: { op: 'add_layer', session_id: target.session.id, layer: tradeSelection },
            });
            if (res.ok && res.data?.layer) {
                notify('info', res.data.scheduler_armed === false
                    ? 'Layer saved — its schedule continues on the next coordinator wake.'
                    : 'Layer added with its own independent schedule.');
            } else notify('error', res.error || 'Could not add layer');
            await loadSessions();
        } finally {
            setBusy(false);
        }
    };

    const stopLayer = async (layerId: string) => {
        const target = active;
        if (!target || !(await guard())) return;
        setStoppingLayerId(layerId);
        try {
            const res = await premiumRequest<{ stopped?: boolean; open_contract_kept?: string | null; message?: string }>('/range', { method: 'POST', body: { op: 'stop_layer', session_id: target.session.id, layer_id: layerId } });
            if (res.ok && res.data?.stopped) notify('info', res.data.message ||
                localize('Layer stopped — its future purchases are blocked; an open contract on it keeps reconciling.'));
            else notify('error', res.error || localize('Layer Stop failed — the layer is unchanged.'));
            await loadSessions();
        } finally {
            setStoppingLayerId(null);
            setBusy(false);
        }
    };

    const resumeLayer = async (layerId: string) => {
        const target = active;
        if (!target || !(await guard())) return;
        try {
            const res = await premiumRequest<{ resumed?: boolean; message?: string }>('/range', { method: 'POST', body: { op: 'resume_layer', session_id: target.session.id, layer_id: layerId } });
            if (res.ok && res.data?.resumed) notify('info', res.data.message || localize('Layer resumed under its own settings and limits.'));
            else notify('error', res.error || localize('Resume failed — the layer is unchanged.'));
            await loadSessions();
        } finally {
            setBusy(false);
        }
    };

    const saveLayerSettings = async (layerId: string, expectedRevision: number | null) => {
        const target = active;
        if (!target || !(await guard())) return;
        try {
            const res = await premiumRequest<{ settings?: TLayerSettings; message?: string }>('/range', {
                method: 'POST',
                body: {
                    op: 'edit_layer',
                    session_id: target.session.id,
                    layer_id: layerId,
                    settings: {
                        duration_value: Number(editorDuration),
                        duration_unit: editorUnit,
                        base_stake: Number(editorStake) || 0,
                        money_management: {
                            system: editorManagement,
                            parameter: editorParameter,
                            ...(editorAdjusts ? { activation: { trigger: editorActivation, threshold: Number(editorThreshold) || 1 } } : {}),
                        },
                        max_trades: Number(editorMaxTrades) || 0,
                        stop_loss: editorStopLoss ? Number(editorStopLoss) : null,
                        take_profit: editorTakeProfit ? Number(editorTakeProfit) : null,
                        expected_revision: expectedRevision ?? undefined,
                    },
                },
            });
            if (res.ok && res.data?.settings) notify('info', res.data.message || localize('Settings saved — they govern the next eligible purchase.'));
            else notify('error', res.error || localize('Could not save the layer settings.'));
            await loadSessions();
            setEditingLayerId(null);
        } finally {
            setBusy(false);
        }
    };

    const sell = async (scope: 'one' | 'selected' | 'all_eligible', ids: string[] = [], session = active?.session) => {
        if (!session || session.loginid !== selectedLoginId || !(await guard())) return;
        try {
            const res = await premiumRequest<{ results: Array<{ state: string; broker_contract_id: string; error: string | null; sold_for: number | null }> }>('/range', {
                method: 'POST',
                body: { op: 'sell', session_id: session.id, scope, contract_row_ids: ids },
            });
            if (res.ok && res.data) {
                // Per-contract accuracy: name each outcome and its reason.
                const detail = res.data.results.map((r) => r.state === 'sold'
                    ? localize('sold for {{amount}}', { amount: r.sold_for ?? '' })
                    : `${r.state}${r.error ? ` — ${r.error}` : ''}`).join(', ');
                notify('info', res.data.results.length
                    ? localize('Sell dispatched — {{detail}}. The sold contract stops; the layer keeps its schedule.', { detail })
                    : localize('No eligible contracts to sell.'));
                await Promise.all([loadSessions(), loadJournal()]);
            } else notify('error', res.error || localize('Sell failed'));
        } finally {
            setBusy(false);
        }
    };

    // Per-contract Stop: only THIS contract's chain is affected — the owning
    // layer keeps its grid cadence and siblings are untouched. A fully
    // settled contract cleans away; no resume action exists for it.
    const stopContractHandler = async (contractRowId: string) => {
        const target = active;
        if (!target || !(await guard())) return;
        try {
            const res = await premiumRequest<{ stopped?: boolean; already_settled?: boolean; message?: string }>('/range', {
                method: 'POST',
                body: { op: 'stop_contract', session_id: target.session.id, contract_row_id: contractRowId },
            });
            if (res.ok && res.data?.stopped) notify('info', res.data.message || localize('Stop is in force for this contract.'));
            else notify('error', res.error || localize('Stop failed — the contract is unchanged.'));
            await loadSessions();
        } finally {
            setBusy(false);
        }
    };

    const deleteJournal = async () => {
        if (!selectedJournal.size) return;
        if (!window.confirm(`Delete ${selectedJournal.size} journal display entries? This cannot be undone. The protected settlement ledger is unaffected.`)) return;
        if (!(await guard())) return;
        try {
            const res = await premiumRequest<{ deleted: number }>('/range', {
                method: 'POST',
                body: { op: 'journal_delete', entry_ids: [...selectedJournal] },
            });
            if (res.ok) notify('info', `${res.data?.deleted ?? 0} journal display entries deleted.`);
            else notify('error', res.error || localize('Could not delete the selected journal entries — nothing was removed.'));
            setSelectedJournal(new Set());
            await loadJournal();
        } finally {
            setBusy(false);
        }
    };

    const exportJournal = () => {
        const rows = [
            ['at_utc', 'kind', 'session', 'symbol', 'planned_entry', 'actual_entry', 'planned_settlement', 'actual_settlement', 'drift_ms', 'amount', 'profit'],
            ...journal.map((j) => [
                j.at_utc, j.kind, j.session_id.slice(0, 8), j.symbol ?? '',
                j.planned_entry_utc ?? '', j.actual_entry_utc ?? '', j.planned_settlement_utc ?? '',
                j.actual_settlement_utc ?? '', j.drift_ms != null ? String(j.drift_ms) : '',
                j.amount != null ? String(j.amount) : '', j.profit != null ? String(j.profit) : '',
            ]),
        ];
        const csv = rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `range-trader-journal-${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
    };

    const allOpen = accountSessions.flatMap(({ session, open_contracts }) => open_contracts.map(contract => ({ ...contract, session })));
    const allLayers = accountSessions.flatMap(({ layers }) => layers);
    const selectedOpenIds = (active?.open_contracts ?? []).filter(contract => selectedContracts.has(contract.id)).map(contract => contract.id);

    /* ================================================================== */
    return (
        <div className='range-trader'>
            <RangeActivityDrawer
                    session={active?.session ?? null}
                    displayBaseline={displayBaseline}
                    journal={active ? journal.filter(entry => entry.session_id === active.session.id) : []}
                    busy={busy}
                    notice={message}
                    onReconnect={reconnectRequired ? reconnectDeriv : undefined}
                    onStopContract={contractRowId => { void stopContractHandler(contractRowId); }}
                    onSellContract={contractRowId => { void sell('one', [contractRowId]); }}
                    onReset={() => { void resetRangeDisplay(); }}
            />
            <div className='range-trader__topbar'>
                <div>
                    <h2 className='range-trader__title'>{localize('Premium Range Trader')}</h2>
                    <p className='range-trader__subtitle'>
                        {localize('Schedule trades on a UTC grid and manage them from one workspace.')}
                    </p>
                </div>
                <div className='range-trader__topchips'>
                    {active ? <Chip tone={active.session.status === 'stopped' || active.session.status === 'completed' ? 'settled' : 'trading-on'}>{active.session.status.replace(/_/g, ' ')}</Chip> : null}
                </div>
            </div>

            {selectedLoginId && !connectionId ? (
                <div className='range-actions'>
                    <button className='range-btn range-btn--ghost' disabled={busy} onClick={connectAccount}>
                        {isPractice ? localize('Link Demo account') : localize('Link Live account')}
                    </button>
                    <span className='range-actions__note'>{localize('Link the selected Deriv account to run Range Trader in the background.')}</span>
                </div>
            ) : null}

            {reconnectRequired ? (
                <button className='range-btn range-btn--primary' disabled={busy} onClick={reconnectDeriv}>
                    {localize('Reconnect to Deriv')}
                </button>
            ) : null}
            {message ? (
                <div className={`range-message range-message--${message.tone}`} role='status'>{message.text}</div>
            ) : null}

            {signalId && <div className='range-message' role='status'>
                {signalLoadError || (signalDraft ? `${signalDraft.title} · ${localize('Signal expires')} ${localTime(signalDraft.schedule.expires_at)}` : localize('Loading signal settings…'))}
                {signalDraft && nowMs < signalActivation && <p>{localize('Starts are available from')} {localTime(signalDraft.schedule.entry_window_start)}</p>}
                {signalDraft && nowMs >= signalExpiry && <p>{localize('This signal has expired.')}</p>}
                {signalDraft && nowMs >= signalActivation && nowMs < signalExpiry && signalCandleBlocked && (
                    <p>{localize('No eligible candle remains in the entry window. Enter now is available until the signal expires.')}</p>
                )}
                <button type='button' className='range-btn range-btn--ghost' onClick={() => {
                    const params = new URLSearchParams(location.search);
                    params.delete('signal');
                    navigate({ hash: location.hash, search: params.toString() }, { replace: true });
                    setGridSeconds(RANGE_DEFAULT_SECONDS);
                }}>{localize('Clear signal')}</button>
            </div>}

            {/* ── 1. Market & Contract Configuration ─────────────────────── */}
            <RangeCard
                title={localize('Market & Contract Configuration')}
                icon={<Layers3 size={18} />}
                hint={localize('Choose the market, contract type, and trade direction. A barrier appears when the selected contract needs one.')}
            >
                <div className='range-grid range-grid--3'>
                    <Field label={localize('Market')}>
                        <select value={symbol} onChange={(e) => { setSymbol(e.target.value); setBarrier(''); setBarrier2(''); }} disabled={!markets.length}>
                            {!markets.length ? <option value={symbol}>{marketsUnavailable ? localize('Markets unavailable') : localize('Loading markets…')}</option> : null}
                            {marketGroups.map(([category, options]) => (
                                <optgroup key={category} label={category}>
                                    {options.map(market => (
                                        <option key={market.symbol} value={market.symbol} disabled={market.closed}>
                                            {market.name}{market.closed ? ` (${localize('closed')})` : ''}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                    </Field>
                    <Field label={localize('Contract Type')}>
                        <select value={selectedGroup?.id ?? ''} disabled={contractOptions.length === 0} onChange={(e) => {
                            setContractGroup(e.target.value);
                            setContractCode('');
                            setBarrier('');
                            setBarrier2('');
                        }}>
                            <option value='' disabled>{currentCatalog ? localize('Select contract type') : localize('Loading contract types…')}</option>
                            {contractOptions.map(group => <option key={group.id} value={group.id}>{localize(group.label)}</option>)}
                        </select>
                    </Field>
                    <Field label={localize('Trade Direction')}>
                        <select value={selectedSide?.code ?? ''} disabled={!selectedGroup} onChange={(e) => { setContractCode(e.target.value); setBarrier(''); setBarrier2(''); }}>
                            {!selectedSide ? <option value=''>{localize('Select a contract type')}</option> : null}
                            {selectedGroup?.sides.map(side => <option key={side.code} value={side.code}>{localize(side.label)}</option>)}
                        </select>
                    </Field>
                </div>
                {barrierType ? (
                    <Field label={barrierType === 'digit' ? localize('Barrier digit (0–9)') : localize('Price barrier')}>
                        <input type='text' inputMode={barrierType === 'digit' ? 'numeric' : 'decimal'} value={barrier} onChange={(e) => setBarrier(e.target.value)} aria-invalid={!barrierValid} />
                    </Field>
                ) : null}
                {selectedGroup?.dualBarrier && (
                    <Field label={localize('Lower price barrier')}>
                        <input type='text' inputMode='decimal' value={barrier2} onChange={e => setBarrier2(e.target.value)} aria-invalid={!barrierValid} />
                    </Field>
                )}
                {currentCatalog?.error && <div className='range-message range-message--error' role='status'>{currentCatalog.error}</div>}
                {(marketsUnavailable || currentCatalog?.error) && (
                    <button className='range-btn range-btn--ghost' onClick={() => setMarketRetry(count => count + 1)}>
                        {localize('Reload markets and contracts')}
                    </button>
                )}
                <p className='range-note'>
                    {localize('Available contracts and durations come from Deriv.')}
                </p>
            </RangeCard>

            {/* ── 2. Timeframe, Duration & Synchronization ───────────────── */}
            <RangeCard
                title={localize('Timeframe, Duration & Synchronization')}
                icon={<Clock3 size={18} />}
                hint={localize('The entry grid controls when trades can open. Contract duration controls how long each trade runs. Set an optional deadline to stop new entries after Start.')}
            >
                <div className='range-grid range-grid--3'>
                    <Field label={localize('Entry grid')}>
                        <select value={gridSeconds} onChange={(e) => { setAutomaticSignalGrid(false); setGridSeconds(Number(e.target.value)); }}>
                            {signalId && validSignalGrid && !PRESETS.some(p => p.value === gridSeconds) && <option value={gridSeconds}>{gridLabel(gridSeconds)}</option>}
                            {PRESETS.filter(p => p.value >= minimumSeconds).map((p) => (
                                <option key={p.value} value={p.value}>{p.label}</option>
                            ))}
                        </select>
                    </Field>
                    <Field label={localize('Contract duration')}>
                        <input type='number' min={1} value={durationValue} onChange={(e) => setDurationValue(Number(e.target.value))} />
                    </Field>
                    <Field label={localize('Duration unit')}>
                        <select value={durationUnit} onChange={(e) => setDurationUnit(e.target.value as DurationUnit)}>
                            {DURATION_UNITS.map(([unit, label]) => (
                                <option key={unit} value={unit} disabled={Boolean(chosenFamily) && !caps[unit]}>
                                    {localize(label)}
                                </option>
                            ))}
                        </select>
                    </Field>
                </div>
                <div className='range-deadline'>
                    <Field label={localize('Stop new entries after')}>
                        <input type='number' min={1} step={1} value={deadlineAmount} onChange={(e) => setDeadlineAmount(e.target.value)} placeholder={localize('No time limit')} aria-invalid={!deadlineValid} />
                    </Field>
                    <div className='range-field'>
                        <select aria-label={localize('Deadline time unit')} value={deadlineUnit} onChange={(e) => setDeadlineUnit(e.target.value as keyof typeof DEADLINE_SECONDS)}>
                            <option value='minutes'>{localize('Minutes')}</option>
                            <option value='hours'>{localize('Hours')}</option>
                            <option value='days'>{localize('Days')}</option>
                        </select>
                    </div>
                </div>
                {!deadlineValid ? <p className='range-note' role='status'>{localize('Enter a positive whole number or leave the deadline blank.')}</p> : null}
                <div className='range-syncbox'>
                    <div className='range-syncbox__row'>
                        <span>{localize('Next scheduled entry')}: {localTime(toUtcIso(boundary))} ({localize(`in ${Math.max(0, Math.floor(msToBoundary / 60000))}m ${Math.max(0, Math.floor((msToBoundary % 60000) / 1000))}s`)})</span>
                        <span>{localize('Next expected expiry')}: {localTime(toUtcIso(boundary + (durationSupported ? durationValue * ({ s: 1000, m: 60000, h: 3600000, d: 86400000 } as Record<string, number>)[durationUnit] : gridSeconds * 1000)))}</span>
                    </div>
                    <div className='range-syncbox__row'>
                        <span>
                            {localize('Force Sync preview')}:{' '}
                            {bridgePreview.feasible
                                ? localize(`wait ${Math.round(bridgePreview.waitMs / 1000)}s → ${bridgePreview.durationUnits}${bridgePreview.durationUnit} bridge`)
                                : localize('no feasible bridge for the remaining time — next full boundary is used')}
                        </span>
                    </div>
                </div>
                {chosenFamily && !durationAllowed ? (
                    <div className='range-message range-message--error'>
                        {durationSupported
                            ? localize('Choose a duration of at least {{minutes}} minutes for offline scheduled trading.', { minutes: minimumSeconds / 60 })
                            : localize('Choose a duration supported by Deriv for this contract.')}
                    </div>
                ) : null}
            </RangeCard>

            {requestedSessionId && sessionsLoaded && (!active || (requestedContractId && !focusedTrade)) && (
                <div className='range-message' role='status'>
                    {localize('This trade is no longer open or is on another Deriv account.')}
                </div>
            )}

            {/* ── 3. Unified Active Trades & Layer Manager ───────────────── */}
            <RangeCard
                title={localize('Unified Active Trades & Layer Manager')}
                focusTrade={focusedTrade}
                icon={<ListChecks size={18} />}
                hint={localize('Review open positions and manage layers here. Each layer follows its own schedule. Deriv decides whether a position can be sold early.')}
            >
                <div className='range-table-wrap'>
                    <table className='range-table'>
                        <thead>
                            <tr>
                                <th />
                                <th>{localize('Layer')}</th>
                                <th>{localize('Contract')}</th>
                                <th>{localize('Stake')}</th>
                                <th>{localize('Start (local)')}</th>
                                <th>{localize('Expected expiry (local)')}</th>
                                <th>{localize('Status')}</th>
                                <th>{localize('Live resale')}</th>
                                <th>{localize('Action')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {allOpen.length === 0 ? (
                                <tr><td colSpan={9} className='range-table__empty'>{localize('No open contracts right now.')}</td></tr>
                            ) : null}
                            {allOpen.map((c) => (
                                <tr key={c.id} id={`range-contract-${c.id}`} tabIndex={-1}>
                                    <td>
                                        <input
                                            type='checkbox'
                                            aria-label={localize('Select contract')}
                                            checked={selectedContracts.has(c.id)}
                                            disabled={c.session.id !== active?.session.id}
                                            onChange={(e) => {
                                                const next = new Set(selectedContracts);
                                                if (e.target.checked) next.add(c.id);
                                                else next.delete(c.id);
                                                setSelectedContracts(next);
                                            }}
                                        />
                                    </td>
                                    <td>{allLayers.find((l) => l.id === c.layer_id)?.label ?? '—'}</td>
                                    <td>{c.symbol} · {c.contract_type}</td>
                                    <td>{money(c.stake, c.session.currency)}</td>
                                    <td>{shortLocal(c.purchase_time_utc)}</td>
                                    <td>{shortLocal(c.expiry_time_utc)}</td>
                                    <td><Chip tone='open'>{c.status}</Chip></td>
                                    <td>
                                        <RangeResaleQuote
                                            key={c.id}
                                            accountId={selectedLoginId}
                                            contractId={c.broker_contract_id}
                                            stake={c.stake}
                                            currency={c.session.currency}
                                        />
                                    </td>
                                    <td>
                                        <div className='range-inline'>
                                            <button className='range-btn range-btn--ghost' disabled={busy} onClick={() => sell('one', [c.id], c.session)}>
                                                {localize('Sell')}
                                            </button>
                                            <button className='range-btn range-btn--ghost' disabled={busy}
                                                aria-label={localize('Stop this contract')}
                                                onClick={() => void stopContractHandler(c.id)}>
                                                {localize('Stop')}
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <div className='range-actions'>
                    <button className='range-btn range-btn--ghost' disabled={busy || selectedOpenIds.length === 0 || !active} onClick={() => sell('selected', selectedOpenIds)}>
                        {localize(`Sell Selected (${selectedOpenIds.length})`)}
                    </button>
                    <button className='range-btn range-btn--ghost' disabled={busy || !active?.open_contracts.length} onClick={() => sell('all_eligible', [])}>
                        {localize(`Sell All Eligible (${active?.open_contracts.length ?? 0})`)}
                    </button>
                    <span className='range-actions__note'>{localize('Deriv updates resale offers live. The final sale price can change before execution.')}</span>
                </div>

                <div className='range-layers'>
                    <h4>{localize('Independent layers')}</h4>
                    {(active?.layers ?? []).map((l) => {
                        const layerStopped = l.suppress_auto_replace || l.status === 'stopped';
                        const layerOpen = (active?.open_contracts ?? []).some(c => c.layer_id === l.id);
                        const stopping = stoppingLayerId === l.id;
                        return (
                            <div className='range-layer-row' key={l.id}>
                                <strong>{l.label}</strong>
                                <span>{l.config.symbol} · {l.config.contract_type}</span>
                                {l.is_bridge && l.status !== 'waiting_boundary' ? <Chip tone='restricted'>{localize('Bridge')}</Chip> : null}
                                {stopping ? <Chip tone='restricted'>{localize('Stopping…')}</Chip>
                                    : layerStopped ? <Chip tone='restricted'>{localize('Stopped')}</Chip>
                                    : <Chip tone='open'>{l.status.replace(/_/g, ' ')}</Chip>}
                                {layerStopped && layerOpen ? <Chip tone='open'>{localize('Contract open')}</Chip> : null}
                                <span>{localize('next')}: {localTime(l.next_boundary_utc)}</span>
                                <span className={signed(l.cumulative_pl)}>{money(l.cumulative_pl)}</span>
                                {!layerStopped ? (
                                    <button className='range-btn range-btn--ghost' disabled={busy || !active}
                                        aria-label={localize('Force Sync {{layer}}', { layer: l.label })}
                                        onClick={() => void forceSync(l)}>
                                        <TimerReset size={15} /> {localize('Force Sync')}
                                    </button>
                                ) : null}
                                <button className='range-btn range-btn--ghost' disabled={busy || !active}
                                    aria-label={localize('Edit {{layer}} settings', { layer: l.label })}
                                    onClick={() => openLayerEditor(l)}>
                                    <Pencil size={14} /> {localize('Edit')}
                                </button>
                                {layerStopped ? (
                                    <button className='range-btn range-btn--ghost' disabled={busy || !active}
                                        aria-label={localize('Resume {{layer}}', { layer: l.label })}
                                        onClick={() => void resumeLayer(l.id)}>
                                        {localize('Resume')}
                                    </button>
                                ) : (
                                    <button className='range-btn range-btn--ghost' disabled={busy || stopping || !active}
                                        onClick={() => void stopLayer(l.id)}>{stopping ? localize('Stopping…') : localize('Stop layer')}</button>
                                )}
                                {layerStopped && layerOpen ? (
                                    <span className='range-actions__note'>{localize('Future trades stopped. Current contract remains open.')}</span>
                                ) : null}
                                {layerStopped && !layerOpen && l.status === 'stopped' ? (
                                    <span className='range-actions__note'>{localize('Stopped — use Resume to re-enable future purchases under its own limits.')}</span>
                                ) : null}
                            </div>
                        );
                    })}
                    <button className='range-btn range-btn--ghost' disabled={busy || !active} onClick={addLayer}>
                        {localize(`Add layer on ${symbol} · ${gridLabel(gridSeconds)}`)}
                    </button>
                    {editingLayerId && active ? (
                        <div className='range-editor' role='dialog' aria-label={localize('Layer settings editor')}
                            onKeyDown={event => { if (event.key === 'Escape') setEditingLayerId(null); }}>
                            <h4>{localize('Edit layer — future purchases')}</h4>
                            <p className='range-actions__note'>{localize('An open contract keeps its accepted stake, duration and expiry. These settings govern the next eligible purchase.')}</p>
                            <div className='range-grid range-grid--3'>
                                <Field label={localize('Duration')}>
                                    <div className='range-inline'>
                                        <input type='number' min={1} value={editorDuration} autoFocus
                                            onChange={e => setEditorDuration(e.target.value)} />
                                        <select value={editorUnit} onChange={e => setEditorUnit(e.target.value as DurationUnit)}>
                                            <option value='s'>{localize('Seconds')}</option>
                                            <option value='m'>{localize('Minutes')}</option>
                                            <option value='h'>{localize('Hours')}</option>
                                        </select>
                                    </div>
                                    {editorUnit !== 'd' && Number(editorDuration) * UNIT_MS[editorUnit] / 1000 < 300 ? (
                                        <p className='range-actions__note'>{localize('Offline scheduled contracts require at least 5 minutes.')}</p>
                                    ) : null}
                                </Field>
                                <Field label={localize('Base stake')}>
                                    <input type='number' min={0.35} step={0.01} value={editorStake}
                                        onChange={e => setEditorStake(e.target.value)} />
                                </Field>
                                <Field label={localize('Max trades (0 = session limit)')}>
                                    <input type='number' min={0} value={editorMaxTrades}
                                        onChange={e => setEditorMaxTrades(e.target.value)} />
                                </Field>
                            </div>
                            <div className='range-grid range-grid--3'>
                                <Field label={localize('Money management')}>
                                    <select value={editorManagement} onChange={e => setEditorManagement(e.target.value as MoneyManagementSystem)}>
                                        <option value='none'>{localize('None')}</option>
                                        <option value='martingale'>{localize('Martingale')}</option>
                                        <option value='add'>{localize('Add Fixed')}</option>
                                        <option value='percentage'>{localize('Account %')}</option>
                                        <option value='compound_win'>{localize('Compound Win')}</option>
                                        <option value='compound_loss'>{localize('Compound Loss')}</option>
                                    </select>
                                </Field>
                                {['martingale', 'add', 'percentage'].includes(editorManagement) ? (
                                    <Field label={editorManagement === 'martingale' ? localize('Multiplier') : editorManagement === 'add' ? localize('Fixed amount') : localize('% of balance')}>
                                        <input type='number' min={0} step={0.01} value={editorParameterInput}
                                            onChange={e => setEditorParameterInput(e.target.value)} />
                                    </Field>
                                ) : null}
                                {editorManagement !== 'none' ? (
                                    <>
                                        <Field label={localize('Adjusts after settlement')}>
                                            <input type='checkbox' checked={editorAdjusts}
                                                onChange={e => setEditorAdjusts(e.target.checked)} />
                                        </Field>
                                        {editorAdjusts ? (
                                            <>
                                                <Field label={localize('Trigger')}>
                                                    <select value={editorActivation} onChange={e => setEditorActivation(e.target.value as RangeActivationTrigger)}>
                                                        <option value='loss'>{localize('After Loss(es)')}</option>
                                                        <option value='win'>{localize('After Win(s)')}</option>
                                                        <option value='recovery_win'>{localize('After Recovery Win(s)')}</option>
                                                        <option value='drawdown'>{localize('After Drawdown')}</option>
                                                        <option value='total_trades'>{localize('After N Trades')}</option>
                                                        <option value='profit_target'>{localize('After Profit Target')}</option>
                                                    </select>
                                                </Field>
                                                <Field label={localize('Threshold')}>
                                                    <input type='number' min={0} step={0.01} value={editorThreshold}
                                                        onChange={e => setEditorThreshold(e.target.value)} />
                                                </Field>
                                            </>
                                        ) : null}
                                    </>
                                ) : null}
                                <Field label={localize('Stop loss')}>
                                    <input type='number' min={0} step={0.01} value={editorStopLoss}
                                        onChange={e => setEditorStopLoss(e.target.value)} />
                                </Field>
                                <Field label={localize('Take profit')}>
                                    <input type='number' min={0} step={0.01} value={editorTakeProfit}
                                        onChange={e => setEditorTakeProfit(e.target.value)} />
                                </Field>
                            </div>
                            <div className='range-actions'>
                                <button className='range-btn range-btn--primary' disabled={busy || !editorManagementValid ||
                                    (editorUnit !== 'd' && Number(editorDuration) * UNIT_MS[editorUnit] / 1000 < 300) ||
                                    !(Number(editorStake) >= 0.35)}
                                    onClick={() => void saveLayerSettings(editingLayerId, editingLayerRevision)}>
                                    {localize('Save')}
                                </button>
                                <button className='range-btn range-btn--ghost' onClick={() => setEditingLayerId(null)}>
                                    {localize('Cancel')}
                                </button>
                                <span className='range-actions__note'>{localize('Escape dismisses without saving.')}</span>
                            </div>
                        </div>
                    ) : null}
                </div>
            </RangeCard>

            {/* ── 4. Start / Stop / Force Sync Controls ──────────────────── */}
            <RangeCard
                title={localize('Start / Stop / Force Sync Controls')}
                icon={<Play size={18} />}
                hint={localize('Start arms the schedule. Stop prevents new entries and leaves open positions to settle. Force Sync tries one shorter trade to align with the next grid boundary.')}
            >
                <div className='range-controls'>
                    <button
                        className='range-btn range-btn--primary'
                        disabled={Boolean(requestedSessionId) || busy || !selectedLoginId || !tradeSelection || !deadlineValid || !managementValid || Boolean(accountRunning) || signalStartBlocked || signalCandleBlocked}
                        onClick={() => void startSession()}
                    >
                        <Play size={15} /> {localize(signalId ? 'Sync to next candle' : 'Start')}
                    </button>
                    {signalId && (
                        <button type='button' className='range-btn range-btn--primary'
                            disabled={busy || !selectedLoginId || !tradeSelection || !deadlineValid || !managementValid || Boolean(accountRunning) || signalStartBlocked}
                            onClick={() => void startSession('now')}>
                            <Play size={15} /> {localize('Enter now')}
                        </button>
                    )}
                    <button className='range-btn range-btn--ghost' disabled={busy || !active} onClick={stopSession}>
                        <Square size={15} /> {localize('Stop')}
                    </button>
                    <button className='range-btn range-btn--ghost' disabled={busy || !defaultSyncLayer} onClick={() => defaultSyncLayer && void forceSync(defaultSyncLayer)}>
                        <TimerReset size={15} /> {localize('Force Sync')}
                    </button>
                    <button className='range-btn range-btn--ghost' disabled={busy} onClick={refreshActivity}>
                        {localize('Refresh activity')}
                    </button>
                </div>
                <p className='range-note'>
                    {localize('Force Sync uses one shorter trade to reach the next grid boundary when Deriv supports the duration. Otherwise, the session waits for the next boundary.')}
                </p>
            </RangeCard>

            {/* ── 5. Trade Settings (penultimate) ────────────────────────── */}
            <RangeCard
                title={localize('Trade Settings')}
                icon={<SlidersHorizontal size={18} />}
                hint={localize('Set your stake, profit and loss targets, and exposure limits.')}
            >
                <fieldset className='range-settings'>
                    <legend>{localize('Stake and limits')}</legend>
                    <div className='range-grid range-grid--4'>
                        <Field label={localize('Base Stake')}><input type='number' min={0.35} step={0.01} value={baseStake} onChange={(e) => setBaseStake(e.target.value)} /></Field>
                        <Field label={localize('Take Profit')}><input type='number' min={0} value={takeProfit} onChange={(e) => setTakeProfit(e.target.value)} placeholder={localize('Optional')} /></Field>
                        <Field label={localize('Stop Loss')}><input type='number' min={0} value={stopLoss} onChange={(e) => setStopLoss(e.target.value)} placeholder={localize('Optional')} /></Field>
                        <Field label={localize('Trade Limit')}><input type='number' min={1} max={500} value={maxTrades} onChange={(e) => setMaxTrades(e.target.value)} /></Field>
                    </div>
                    <div className='range-grid range-grid--3'>
                        <Field label={localize('Maximum Stake')}><input type='number' min={0.35} step={0.01} value={maxStake} onChange={(e) => setMaxStake(e.target.value)} /></Field>
                        <Field label={localize('Open Exposure Limit')}><input type='number' min={0.7} step={0.01} value={maxExposure} onChange={(e) => setMaxExposure(e.target.value)} /></Field>
                        <Field label={localize('Layer Limit')}><input type='number' min={1} max={8} value={maxLayers} onChange={(e) => setMaxLayers(e.target.value)} /></Field>
                    </div>
                </fieldset>

                <fieldset className='range-settings'>
                    <legend>{localize('Money Management')}</legend>
                    <div className='range-grid range-grid--3'>
                        <Field label={localize('Method')}>
                            <select value={management} onChange={(e) => setManagement(e.target.value as MoneyManagementSystem)}>
                                {MONEY_MANAGEMENT.map(([system, label]) => (
                                    <option key={system} value={system}>{localize(label)}</option>
                                ))}
                            </select>
                        </Field>
                        {management === 'martingale' && (
                            <Field label={localize('Multiplier')}><input type='number' min={1} max={5} step={0.1} value={multiplier} onChange={(e) => setMultiplier(e.target.value)} /></Field>
                        )}
                        {management === 'add' && (
                            <Field label={localize('Amount to add')}><input type='number' min={0.01} step={0.01} value={fixedAmount} onChange={(e) => setFixedAmount(e.target.value)} /></Field>
                        )}
                        {management === 'percentage' && (
                            <Field label={localize('Balance percentage')}><input type='number' min={0.01} max={100} step={0.01} value={balancePercent} onChange={(e) => setBalancePercent(e.target.value)} /></Field>
                        )}
                        {adjustsAfterSettlement && (
                            <Field label={localize('Max steps')}><input type='number' min={1} max={8} value={recoveryRounds} onChange={(e) => setRecoveryRounds(e.target.value)} /></Field>
                        )}
                    </div>
                    {adjustsAfterSettlement && (
                        <div className='range-grid range-grid--3'>
                            <Field label={localize('When to Apply Money Management')}>
                                <select value={activation} onChange={event => setActivation(event.target.value as RangeActivationTrigger)}>
                                    {RANGE_ACTIVATION_OPTIONS.map(({ value, label }) => (
                                        <option key={value} value={value}>{localize(label)}</option>
                                    ))}
                                </select>
                            </Field>
                            <Field label={activationIsAmount ? localize('Amount') : localize('Count')}>
                                <input type='number' value={activationThreshold} min={activationIsAmount ? 0.01 : 1}
                                    step={activationIsAmount ? 0.01 : 1} aria-invalid={!activationValid}
                                    onChange={event => setActivationThreshold(event.target.value)} />
                            </Field>
                        </div>
                    )}
                    {adjustsAfterSettlement && <p className='range-note'>{localize('The stake returns to Base Stake when the next step exceeds Maximum Stake or Max Steps.')}</p>}
                </fieldset>
            </RangeCard>

            {/* ── 6. Premium Range Trader Journal (FINAL card) ───────────── */}
            <RangeCard
                title={localize('Premium Range Trader Journal')}
                icon={<Settings2 size={18} />}
                hint={localize('Review entries, settlements, and profit or loss. Export the journal or remove selected display entries.')}
            >
                <div className='range-actions'>
                    <button className='range-btn range-btn--ghost' onClick={exportJournal}><Download size={14} /> {localize('Export CSV')}</button>
                    <button className='range-btn range-btn--ghost' disabled={selectedJournal.size === 0} onClick={deleteJournal}>
                        <Trash2 size={14} /> {localize(`Delete selected (${selectedJournal.size})`)}
                    </button>
                    <span className='range-actions__note'>{localize('Deleting journal display entries does not touch the protected settlement ledger.')}</span>
                </div>
                <div className='range-table-wrap'>
                    <table className='range-table'>
                        <thead>
                            <tr>
                                <th />
                                <th>{localize('When (UTC)')}</th>
                                <th>{localize('Event')}</th>
                                <th>{localize('Market')}</th>
                                <th>{localize('Planned entry')}</th>
                                <th>{localize('Actual entry')}</th>
                                <th>{localize('Expiry drift')}</th>
                                <th>{localize('Amount')}</th>
                                <th>{localize('Profit')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            {journal.length === 0 ? (
                                <tr><td colSpan={9} className='range-table__empty'>{localize('Journal is empty — entries appear as the session executes.')}</td></tr>
                            ) : null}
                            {journal.map((j) => (
                                <tr key={j.id}>
                                    <td>
                                        <input
                                            type='checkbox'
                                            aria-label={localize('Select journal entry')}
                                            checked={selectedJournal.has(j.id)}
                                            onChange={(e) => {
                                                const next = new Set(selectedJournal);
                                                if (e.target.checked) next.add(j.id);
                                                else next.delete(j.id);
                                                setSelectedJournal(next);
                                            }}
                                        />
                                    </td>
                                    <td>{j.at_utc.replace('T', ' ').replace('Z', '')}</td>
                                    <td>{j.kind.replace(/_/g, ' ')}</td>
                                    <td>{j.symbol ?? '—'}</td>
                                    <td>{shortLocal(j.planned_entry_utc)}</td>
                                    <td>{shortLocal(j.actual_entry_utc)}</td>
                                    <td>{j.drift_ms != null ? `${(j.drift_ms / 1000).toFixed(1)}s` : '—'}</td>
                                    <td>{money(j.amount)}</td>
                                    <td className={signed(j.profit)}>{money(j.profit)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </RangeCard>

            <p className='range-disclaimer'>
                {localize('Risk notice: automated tools follow your configured rules — they cannot guarantee profit or prevent losses. Scheduling drift and broker restrictions are displayed honestly; expiry timestamps shown are estimates until the broker confirms settlement.')}
            </p>
        </div>
    );
};

export default observer(RangeTraderPage);

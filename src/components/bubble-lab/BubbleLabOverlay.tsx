// Bubble Lab — the floating trading assistant overlay.
//
// This component is a UI + context adapter ONLY. It renders the approved
// mascot/panel artwork, mirrors the Trading Lab's canonical state through
// bubble-lab-bridge, and dispatches the lab's own commands (start/stop,
// config patch, market/tool selection). It owns no trade logic, no
// validation, no subscriptions of its own beyond the bridge snapshot and
// the canonical journal stream (see MASTER_IMPLEMENTATION.md §5–§8).

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { formatMoney as formatCurrencyAmount, getCurrencyDisplayCode } from '@/components/shared';
import { getCurrentTick, hasContractEntered, isOpen, isValidToSell } from '@/components/shared';
import Money from '@/components/shared_ui/money/money';
import { TContractInfo } from '@/components/summary/summary-card.types';
import { transaction_elements } from '@/constants/transactions';
import { LogTypes, MessageTypes } from '@/external/bot-skeleton/constants/messages';
import { getContractTypeName } from '@/external/bot-skeleton/utils/contract';
import { useStore } from '@/hooks/useStore';
import type { ContractTypeConfig, DigitContractType } from '@/pages/digit-trading-lab/digit-trading-engine';
import { getEffectiveBaseStake } from '@/pages/digit-trading-lab/digit-trading-engine';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { getTransactionIdentity } from '@/stores/transaction-identity';
import { computeTransactionStatistics } from '@/stores/transactions-store';
import { getSymbolDisplayNameSync } from '@/utils/symbol-display-name';
import {
    adaptBubbleLabMarketToContract,
    describeDurationValidity,
    reconcileBubbleLabDuration,
} from './bubble-lab-adaptation';
import {
    playBubbleLabPreview,
    SETTLEMENT_LOSS_SOUNDS,
    SETTLEMENT_WIN_SOUNDS,
    stopAllBubbleLabAudio,
} from './bubble-lab-audio';
import {
    clearBubbleLabEvents,
    clearRetainedBubbleLabContext,
    getBubbleLabActions,
    getBubbleLabContext,
    getBubbleLabEvents,
    isBubbleLabMounted,
    pushBubbleLabEvent,
    subscribeBubbleLab,
    TBubbleLabContext,
    TBubbleLabDurationSupport,
    TBubbleLabEvent,
    TBubbleLabMarketOption,
} from './bubble-lab-bridge';
import {
    clearBubbleLabHistoryScope,
    getBubbleLabConfigState,
    getEmptyBubbleLabConfigState,
    isBubbleLabOwnedContract,
    patchBubbleLabConfig,
    setBubbleLabBarrierDigit,
    setBubbleLabContract,
    setBubbleLabSymbol,
    subscribeBubbleLabConfig,
} from './bubble-lab-config';
import {
    clearInvalidFields,
    getInvalidFieldMessages,
    getInvalidFieldsVersion,
    setFieldInvalid,
    subscribeInvalidFields,
} from './bubble-lab-draft-validation';
import {
    dispatchBubbleLabToggle,
    getBubbleLabPrefs,
    isBubbleLabEnabled,
    isBubbleLabReducedMotion,
    subscribeBubbleLabEnabled,
    subscribeBubbleLabPrefs,
    TBubbleLabPrefs,
    updateBubbleLabPrefs,
} from './bubble-lab-preference';
import { useBubbleLabStandaloneContext } from './bubble-lab-standalone-context';
import { BubbleLabDigitHelper } from './BubbleLabDigitHelper';
import { BubbleLabHistograms } from './BubbleLabHistograms';
import './bubble-lab.scss';

// Static, locally-bundled mascot sprites (no network fetch, MASTER_IMPLEMENTATION.md §8).
const MASCOT_SPRITES: Record<string, string> = {
    idle: '/assets/bubble-lab/idle.png',
    thinking: '/assets/bubble-lab/thinking.png',
    trading: '/assets/bubble-lab/trading.png',
    win: '/assets/bubble-lab/win.png',
    loss: '/assets/bubble-lab/loss.png',
};

const DURATION_UNIT_LIMITS: Record<string, { min: number; max: number; label: string }> = {
    t: { min: 1, max: 10, label: 'Ticks' },
    s: { min: 1, max: 15, label: 'Seconds' },
    m: { min: 1, max: 60, label: 'Minutes' },
    h: { min: 1, max: 24, label: 'Hours' },
    d: { min: 1, max: 365, label: 'Days' },
};

/**
 * Resolve the duration controls for the CURRENT contract/market (addendum).
 * The authoritative source is `context.durationSupport` — built by the
 * Trading Lab from the same helpers its own card renders (per-contract unit
 * options, verified limits, Boom/Crash provider ranges). The legacy static
 * table applies only when a context without duration support is rendered
 * (historical test fixtures), never in the live app.
 */
type TResolvedDurationSupport = {
    /** False → the contract exposes no shared duration control at all. */
    visible: boolean;
    /** True while provider capability is not yet known (Boom/Crash before
     *  discovery completes) — fields render but stay disabled, mirroring the
     *  lab card's own behavior. */
    disabled: boolean;
    units: { value: string; label: string }[];
    limitsFor: (unit: string) => { min: number; max: number };
    allowed: TBubbleLabDurationSupport['allowed'];
};

const resolveDurationSupport = (context: TBubbleLabContext): TResolvedDurationSupport | null => {
    const support: TBubbleLabDurationSupport | undefined = context.durationSupport;
    if (support) {
        if (support.hidden) return null;
        return {
            visible: true,
            disabled: support.units.length === 0,
            units: support.units,
            limitsFor: (unit: string) => support.limits?.[unit] || { min: 1, max: 10 },
            allowed: support.allowed,
        };
    }
    // Legacy fixtures without published support — the historical static table.
    const units = Object.entries(DURATION_UNIT_LIMITS).map(([value, meta]) => ({ value, label: meta.label }));
    return {
        visible: true,
        disabled: false,
        units,
        limitsFor: (unit: string) => DURATION_UNIT_LIMITS[unit] || { min: 1, max: 10 },
        allowed: null,
    };
};

/**
 * Whether a duration value is valid for the selected unit (addendum).
 * Boom/Crash provider ranges are discrete — a value must fall inside one of
 * the advertised ranges; plain contracts use the continuous min/max bounds.
 * Reports the SAME verdict the lab's own purchase gate enforces (the gate
 * remains authoritative — an out-of-range value is visible but can never
 * reach a proposal).
 *
 * Implementation lives in bubble-lab-adaptation (shared with the contract ⇄
 * market ⇄ duration reconciliation — ONE verdict source for render, gate
 * notice and adaptation).
 */

const MM_OPTIONS = [
    { value: 'none', label: 'None' },
    { value: 'martingale', label: 'Martingale' },
    { value: 'add', label: 'Add Fixed' },
    { value: 'percentage', label: '% of Balance' },
    { value: 'stake_list', label: 'Stake List' },
    { value: 'compound_win', label: 'Compound Win+Stake' },
    { value: 'cwr', label: 'Compound Win Recovery' },
];

const STAKE_MODE_OPTIONS = [
    { value: 'fixed', label: 'Base Stake' },
    { value: 'percentage', label: '% of Balance' },
];

const EXECUTION_MODE_OPTIONS = [
    { value: 'conditions', label: 'Check conditions each trade' },
    { value: 'continuous', label: 'Back to back after first signal' },
    { value: 'continuous_recovery_analysis', label: 'Back to back + analysis after recovery' },
];

const TICK_SPEED_OPTIONS = [
    { value: 'normal', label: 'Normal' },
    { value: 'medium', label: 'Medium' },
    { value: 'fast', label: 'Fast Tick' },
];

type TSurface = 'collapsed' | 'expanded';
type TExpression = 'idle' | 'thinking' | 'trading' | 'win' | 'loss';
// DIGIT HELPER ADDENDUM — the tab id joins the canonical union; every tab
// consumer below (icons, tab row, compact menu, body switch) is typed against
// this union, so the compiler pins the new section into each surface.
type TTab = 'trade' | 'settings' | 'stats' | 'alerts' | 'histograms' | 'digit_helper';
type TAlertFilter = 'all' | 'trades' | 'warnings';
type TStatsSubview = 'summary' | 'transactions' | 'journal';

/** Compact transaction row drawn from the authoritative transactions store.
    Columns mirror the real drawer's Transactions tab (Type · Entry/Exit spot
    · Buy price · P/L) plus the row meta the drawer surfaces in its popover
    (contract identity, market display name, purchase timestamp) and the
    resale state the drawer's contract card exposes (MASTER PRECISION AUDIT
    §5 — Sell uses the SAME predicates as the drawer's own sell button). */
type TStatsTransactionRow = {
    key: string;
    reference: string;
    typeName: string;
    market: string;
    purchaseTime: string;
    entrySpot: string;
    exitSpot: string;
    stake: number;
    payout: number;
    profit: number;
    isCompleted: boolean;
    isWin: boolean;
    /** Broker resale eligibility of the OPEN contract (is_valid_to_sell). */
    canSell: boolean;
    contract: TContractInfo;
    /** True once the contract has an entry spot (the drawer's own
     *  precondition for offering resale at all). */
    hasEntered: boolean;
    /** True while the contract is still open (status 'open'). */
    isOpen: boolean;
};

type TJournalMessage = {
    id: string;
    message: string;
    messageType: string;
    time: string;
    extra?: Record<string, unknown>;
};

/** Tap-vs-drag suppression (tap ≠ drag) — scoped to the dragged surface so a
 * finished PANEL drag can never swallow a ROBOT click (or vice versa). */
const suppressTapClickRef = { value: false, target: 'mascot' as 'mascot' | 'panel' };

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The shared contract predicates accept the shared ProposalOpenContract
 *  shape; the store's records carry the summary-flavored variant — the SAME
 *  cast the drawer's own contract card applies at this boundary. */
const asSharedContractInfo = (contract: TContractInfo) => contract as unknown as Parameters<typeof isValidToSell>[0];

/** Invalid-draft blocker version — Start re-renders when any field fails commit. */
const useInvalidFieldBlocker = () => useSyncExternalStore(subscribeInvalidFields, getInvalidFieldsVersion, () => 0);

const formatMoney = (value: number, currency: string) => {
    const sign = value > 0 ? '+' : '';
    try {
        return `${sign}${value.toFixed(2)} ${currency}`;
    } catch {
        return `${sign}${value.toFixed(2)}`;
    }
};

const formatClockTime = (time: number) => {
    const date = new Date(time);
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
};

const getEventSeverityClass = (event: TBubbleLabEvent) => {
    if (event.kind === 'error') return 'bl-event--error';
    if (event.kind === 'settlement') {
        // SIGNED transaction results (MASTER INTEGRATION §2): a settlement's
        // styling follows its ACTUAL signed profit — a break-even settlement
        // (profit 0) is neutral, never forced into the loss bucket.
        const profit = event.profit ?? 0;
        if (profit > 0) return 'bl-event--win';
        if (profit < 0) return 'bl-event--loss';
        return 'bl-event--neutral';
    }
    return 'bl-event--info';
};

const getJournalSeverityClass = (messageType: string) => {
    if (messageType === 'error') return 'bl-event--error';
    if (messageType === 'notify') return 'bl-event--warning';
    return 'bl-event--info';
};

// ─── Market catalog presentation (Improvement C) ────────────────────────
// The marketOptions snapshot IS the authoritative Trading Lab catalog (built
// by digit-trading-lab from the same shared market-catalog module the Trading
// Lab selector uses — same identities, labels, grouping and ordering, one
// entry per distinct market). The select renders it through consecutive
// optgroups so the canonical category/subcategory ordering survives native
// dropdown rendering without redesigning Bubble Lab's own dropdown styling.

type TMarketGroup = { label: string | null; options: TBubbleLabMarketOption[] };

const groupMarketOptions = (options: TBubbleLabMarketOption[]): TMarketGroup[] => {
    const groups: TMarketGroup[] = [];
    (options || []).forEach(option => {
        const label = option.groupLabel || null;
        const last = groups[groups.length - 1];
        if (last && last.label === label) last.options.push(option);
        else groups.push({ label, options: [option] });
    });
    return groups;
};

const marketOptionLabel = (option: TBubbleLabMarketOption) => {
    if (option.status === 'suspended' || option.status === 'closed') {
        return `${option.name} — ${option.statusLabel || (option.status === 'suspended' ? 'Suspended' : 'Market closed')}`;
    }
    return option.name;
};

// ─── Stats drawer-parity helpers (Improvement A) ────────────────────────
// Rows are derived READ-ONLY from the authoritative transactions store — the
// SAME records and identity the drawer's Transactions tab renders. No second
// accounting model exists: totals come from the store's own `statistics`
// getter, open contracts from the store's lifecycle, settlement updates land
// in-place by contract identity.

const buildStatsTransactionRows = (
    transactions: Array<{ type: string; data?: unknown }> | undefined
): TStatsTransactionRow[] => {
    const rows: TStatsTransactionRow[] = [];
    (transactions || []).forEach(entry => {
        if (!entry || entry.type !== transaction_elements.CONTRACT || typeof entry.data !== 'object' || !entry.data) {
            return;
        }
        const contract = entry.data as TContractInfo;
        const identity = getTransactionIdentity(contract);
        const profit = Number(contract.profit) || 0;
        const isCompleted = Boolean(contract.is_completed);
        // The drawer's popover shows display_name / the synced symbol name —
        // the same presentation is used here.
        const symbolText = String(contract.underlying_symbol || '');
        const market =
            String(contract.display_name || '') ||
            (symbolText ? getSymbolDisplayNameSync(symbolText) : '') ||
            symbolText;
        // The store persists the broker's purchase stamp as a formatted GMT
        // string — shown compactly, same information as the drawer's
        // "Start time" popover row.
        const purchaseTime = String(contract.date_start || '').replace(/\s*\[?GMT\]?\s*$/, '');
        rows.push({
            key: String(identity ?? contract.contract_id ?? contract.id ?? rows.length),
            reference: String(identity ?? contract.contract_id ?? contract.id ?? '—'),
            typeName: String(getContractTypeName(contract)),
            market,
            purchaseTime,
            entrySpot: String(contract.entry_spot ?? contract.entry_tick ?? '—'),
            exitSpot: String(contract.exit_spot ?? contract.exit_tick ?? '—'),
            stake: Number(contract.buy_price) || 0,
            payout: Number(contract.payout) || Number(contract.bid_price) || 0,
            profit,
            isCompleted,
            isWin: isCompleted && profit > 0,
            // MASTER PRECISION AUDIT §5 — the EXACT predicates the drawer's
            // contract card uses for its Sell button. The broker's
            // is_valid_to_sell arrives through the canonical records (the
            // lab's eligibility refresh below feeds the SAME store), so
            // resale is offered only when Deriv actually offers it.
            canSell: !isCompleted && isValidToSell(asSharedContractInfo(contract)),
            contract,
            hasEntered: hasContractEntered(asSharedContractInfo(contract)),
            isOpen: !isCompleted && isOpen(asSharedContractInfo(contract)),
        });
    });
    return rows;
};

/** Drawer FormatMessage-equivalent text for SUCCESS journal rows. */
const getJournalRowText = (
    message: string,
    messageType: string,
    extra: Record<string, unknown> | undefined,
    currency: string
) => {
    const data = extra || {};
    if (messageType === MessageTypes.SUCCESS) {
        switch (message) {
            case LogTypes.PURCHASE:
                return `Bought: ${String(data.longcode ?? '')} (ID: ${String(data.transaction_id ?? '')})`;
            case LogTypes.SELL:
                return `Sold for: ${String(data.sold_for ?? '')}`;
            case LogTypes.PROFIT:
            case LogTypes.LOST: {
                const profit = Number(data.profit) || 0;
                const rowCurrency = String(data.currency || currency);
                const amount = `${formatCurrencyAmount(rowCurrency, profit, true)} ${getCurrencyDisplayCode(rowCurrency)}`;
                return message === LogTypes.PROFIT ? `Profit amount: ${amount}` : `Loss amount: ${amount}`;
            }
            case LogTypes.WELCOME: {
                const current = String(data.current_currency || '');
                return current ? `You are using your ${current} account.` : '';
            }
            case LogTypes.WELCOME_BACK: {
                const current = String(data.current_currency || '');
                return current
                    ? `Welcome back! Your messages have been restored. You are using your ${current} account.`
                    : 'Welcome back! Your messages have been restored.';
            }
            case LogTypes.LOAD_BLOCK:
                return 'Blocks are loaded successfully';
            case LogTypes.NOT_OFFERED:
                return 'Resale of this contract is not offered.';
            default:
                return message;
        }
    }
    return message;
};

/** Accessible switch row reusing the approved Bubble Lab switch styling. */
const SwitchRow: React.FC<{ label: string; checked: boolean; hint?: string; onChange: (checked: boolean) => void }> = ({
    label,
    checked,
    hint,
    onChange,
}) => (
    <div className='bl-field'>
        <div className='bl-switch-row'>
            <FieldLabel>{label}</FieldLabel>
            <button
                type='button'
                role='switch'
                aria-checked={checked}
                aria-label={label}
                className={`bl-switch ${checked ? 'bl-switch--on' : ''}`}
                onClick={() => onChange(!checked)}
            >
                <span className='bl-switch__thumb' />
            </button>
        </div>
        {hint && <span className='bl-field__hint'>{hint}</span>}
    </div>
);

const useViewportClamp = () => {
    return useCallback((x: number, y: number, width: number, height: number) => {
        const margin = 8;
        const maxX = Math.max(margin, window.innerWidth - width - margin);
        const maxY = Math.max(margin, window.innerHeight - height - margin);
        return { x: clamp(x, margin, maxX), y: clamp(y, margin, maxY) };
    }, []);
};

// ─── Collapsed mascot ───────────────────────────────────────────────────

const BubbleMascot: React.FC<{
    expression: TExpression;
    unread: number;
    onToggle: () => void;
    onDragStart: (event: React.PointerEvent) => void;
    isDragging: boolean;
    reducedMotion: boolean;
}> = ({ expression, unread, onToggle, onDragStart, isDragging, reducedMotion }) => (
    <button
        type='button'
        className={`bl-mascot ${isDragging ? 'bl-mascot--dragging' : ''} ${reducedMotion ? 'bl-mascot--reduced' : ''}`}
        aria-label={`Bubble Lab, ${unread > 0 ? `${unread} unread alerts, ` : ''}click to expand`}
        onPointerDown={onDragStart}
        onClick={() => {
            // A drag that moved suppresses the trailing click (tap ≠ drag),
            // scoped to THIS surface.
            if (suppressTapClickRef.value && suppressTapClickRef.target === 'mascot') return;
            onToggle();
        }}
    >
        <span className='bl-mascot__rim' aria-hidden='true' />
        <img className='bl-mascot__face' src={MASCOT_SPRITES[expression]} alt='' draggable={false} />
        {unread > 0 && (
            <span className='bl-mascot__badge' aria-live='polite'>
                {unread > 9 ? '9+' : unread}
            </span>
        )}
    </button>
);

// ─── Shared field primitives ────────────────────────────────────────────

const FieldLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <span className='bl-field__label'>{children}</span>
);

/**
 * Editable numeric field with a REAL text draft (master repair §8).
 *
 * The committed value lives in the canonical config; the visible text lives
 * here as a draft. Deleting the draft leaves it EMPTY — zero is never
 * injected (`Number('')`, `parseFloat(x) || 0` and per-keystroke
 * normalization are exactly the defects being repaired). The draft is parsed
 * and validated ONLY on the commit boundary (blur / Enter); an invalid or
 * blank draft registers a field error (bubble-lab-draft-validation) which
 * blocks Start, and the previously committed value stays canonical until a
 * valid value is committed. Live context updates never overwrite an actively
 * edited draft, and the input element is never recreated while typing.
 */
const EditableNumberInput: React.FC<{
    /** Stable registry id — also the React key anchor for this field. */
    id: string;
    label: string;
    value: number;
    min?: number;
    max?: number;
    step?: number;
    integer?: boolean;
    disabled?: boolean;
    hint?: string;
    onChange: (value: number) => void;
}> = ({ id, label, value, min, max, step = 1, integer, disabled, hint, onChange }) => {
    const formatCommitted = (committed: number) => (Number.isFinite(committed) ? String(committed) : '');
    const [draft, setDraft] = useState<string>(() => formatCommitted(value));
    const [error, setError] = useState<string | null>(null);
    const focusedRef = useRef(false);

    // Resync the visible draft ONLY while the field is not being edited, so
    // incoming ticks, stats and hydration never clobber the user's typing.
    useEffect(() => {
        if (focusedRef.current) return;
        setDraft(formatCommitted(value));
        setError(null);
        setFieldInvalid(id, null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, id]);

    // Unmount (tab switch, feature OFF) must not leave a stale blocker behind.
    useEffect(() => () => setFieldInvalid(id, null), [id]);

    const commitDraft = () => {
        const raw = draft.trim();
        if (raw === '') {
            setError('Required — enter a value.');
            setFieldInvalid(id, `${label} is required.`);
            return;
        }
        const parsed = Number(raw);
        if (!Number.isFinite(parsed)) {
            setError('Enter a valid number.');
            setFieldInvalid(id, `${label} must be a valid number.`);
            return;
        }
        if (integer && !Number.isInteger(parsed)) {
            setError('Enter a whole number.');
            setFieldInvalid(id, `${label} must be a whole number.`);
            return;
        }
        if (min !== undefined && parsed < min) {
            setError(`Minimum is ${min}.`);
            setFieldInvalid(id, `${label} must be at least ${min}.`);
            return;
        }
        if (max !== undefined && parsed > max) {
            setError(`Maximum is ${max}.`);
            setFieldInvalid(id, `${label} must be at most ${max}.`);
            return;
        }
        // Valid commit: clear the error, normalize the draft, publish once.
        setFieldInvalid(id, null);
        setError(null);
        setDraft(String(parsed));
        if (parsed !== value) onChange(parsed);
    };

    return (
        <label className={`bl-field ${error ? 'bl-field--invalid' : ''}`}>
            <FieldLabel>{label}</FieldLabel>
            <input
                className='bl-field__input'
                type='text'
                inputMode='decimal'
                value={draft}
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                aria-label={label}
                aria-invalid={error ? true : undefined}
                onFocus={() => {
                    focusedRef.current = true;
                }}
                onChange={event => setDraft(event.target.value)}
                onBlur={() => {
                    focusedRef.current = false;
                    commitDraft();
                }}
                onKeyDown={event => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        commitDraft();
                    } else if (event.key === 'Escape') {
                        event.preventDefault();
                        setDraft(formatCommitted(value));
                        setError(null);
                        setFieldInvalid(id, null);
                    }
                }}
            />
            {error && (
                <span className='bl-field__error' role='alert'>
                    {error}
                </span>
            )}
            {hint && <span className='bl-field__hint'>{hint}</span>}
        </label>
    );
};

const SelectInput: React.FC<{
    label: string;
    value: string;
    options: { value: string; label: string }[];
    disabled?: boolean;
    onChange: (value: string) => void;
}> = ({ label, value, options, disabled, onChange }) => (
    <label className='bl-field'>
        <FieldLabel>{label}</FieldLabel>
        <select
            className='bl-field__input bl-field__input--select'
            value={value}
            disabled={disabled}
            aria-label={label}
            onChange={event => onChange(event.target.value)}
        >
            {options.map(option => (
                <option key={option.value} value={option.value}>
                    {option.label}
                </option>
            ))}
        </select>
    </label>
);

// ─── Duration fields (addendum) ─────────────────────────────────────────
// The EXACT duration controls the selected contract and market support:
// value + unit rendered from the authoritative durationSupport (per-contract
// units, verified limits, Boom/Crash provider ranges). Both Bubble Lab tabs
// (Trade and Settings) render the same component and patch Bubble Lab's OWN
// independent configuration (MASTER PRECISION AUDIT §1) — the Trading Lab's
// stored configuration is never touched, and Bubble Lab's durations never
// leak into it. Units the contract does not support are never offered.

const DurationFields: React.FC<{ context: TBubbleLabContext; idPrefix?: string }> = ({
    context,
    idPrefix = 'bl-duration',
}) => {
    // MASTER PRECISION AUDIT §1 — edits land in Bubble Lab's OWN independent
    // configuration for ITS selected family (never the Trading Lab's).
    const family = context.contractType as DigitContractType;
    const config = context.config;
    const support = resolveDurationSupport(context);
    if (!support || !support.visible) return null; // contract exposes no shared duration control
    const disabled = support.disabled;
    const limits = support.limitsFor(config.durationUnit);
    const validity = describeDurationValidity(
        config.purchaseDuration,
        config.durationUnit,
        support.limitsFor,
        support.allowed
    );
    // Unit switches keep the value when it is valid in the new unit, exactly
    // like the lab's own unit dropdown; otherwise the new unit's own minimum.
    const changeUnit = (nextUnit: string) => {
        if (support.disabled) return;
        const nextLimits = support.limitsFor(nextUnit);
        const kept = describeDurationValidity(config.purchaseDuration, nextUnit, support.limitsFor, support.allowed);
        const unit = nextUnit as ContractTypeConfig['durationUnit'];
        patchBubbleLabConfig(
            family,
            kept.ok
                ? { durationUnit: unit }
                : {
                      durationUnit: unit,
                      purchaseDuration: Math.min(nextLimits.max, Math.max(nextLimits.min, config.purchaseDuration)),
                  }
        );
    };

    return (
        <label className='bl-field'>
            <FieldLabel>Duration</FieldLabel>
            <div className='bl-duration-row'>
                <EditableNumberInput
                    id={`${idPrefix}-value`}
                    label='Duration value'
                    value={config.purchaseDuration}
                    min={limits.min}
                    max={limits.max}
                    integer
                    disabled={disabled}
                    onChange={value => patchBubbleLabConfig(family, { purchaseDuration: value })}
                />
                <select
                    className='bl-field__input bl-field__input--select'
                    value={config.durationUnit}
                    aria-label='Duration unit'
                    disabled={disabled}
                    onChange={event => changeUnit(event.target.value)}
                >
                    {support.units.map(option => (
                        <option key={option.value} value={option.value}>
                            {option.label}
                        </option>
                    ))}
                </select>
            </div>
            {support.disabled ? (
                <span className='bl-field__hint'>
                    Select the market first — the provider sets the allowed duration for each market.
                </span>
            ) : !validity.ok ? (
                <span className='bl-field__hint bl-field__hint--warn'>
                    Not valid: {validity.reason}. The purchase gate keeps this duration from reaching a proposal until
                    it is corrected.
                </span>
            ) : (
                <span className='bl-field__hint'>
                    {`Verified for ${context.contractLabel}: ${limits.min}–${limits.max} ${
                        support.units.find(option => option.value === config.durationUnit)?.label || config.durationUnit
                    }`}
                </span>
            )}
        </label>
    );
};

// ─── Trade tab ──────────────────────────────────────────────────────────

// observer: the Trade Area's percentage-stake hint follows the LIVE account
// balance (the same store field the execution pipeline reads).
const TradeTab: React.FC<{
    context: TBubbleLabContext;
    onStartIntent: () => void;
    adaptationNotice?: string | null;
}> = observer(({ context, onStartIntent, adaptationNotice }) => {
    const actions = getBubbleLabActions();
    const store = useStore();
    const config = context.config;
    // MASTER PRECISION AUDIT §1 — Bubble Lab's OWN selection controls. Edits
    // mutate the independent bubble store only.
    const family = context.contractType as DigitContractType;
    const contractOption = context.contractOptions.find(option => option.value === context.contractType);
    const usesPrediction = Boolean(contractOption?.uses_prediction);
    const usesBarrier = Boolean(contractOption?.uses_digit_barrier);
    const predictionValue = config.prediction || '';
    const invalidVersion = useInvalidFieldBlocker();
    const invalidMessages = invalidVersion >= 0 ? getInvalidFieldMessages() : [];
    const marketGroups = useMemo(() => groupMarketOptions(context.marketOptions), [context.marketOptions]);
    // A bubble-origin run is active: selection is locked to the run's own
    // contract/market (Stop stays available; switching would retarget the
    // session). Never blocks Start/Stop/close.
    const selectionLocked = Boolean(context.selectionLocked);
    // MASTER PRECISION AUDIT §2 — the honest duration gate: an unsupported
    // duration NEVER reaches a proposal. The Start control blocks with the
    // REAL limitation instead of silently substituting values.
    const durationSupport = resolveDurationSupport(context);
    const durationValidity = durationSupport
        ? describeDurationValidity(
              config.purchaseDuration,
              config.durationUnit,
              durationSupport.limitsFor,
              durationSupport.allowed
          )
        : { ok: true, reason: '' };
    const durationBlocked = !durationValidity.ok;
    // PHASE 8 — Trade Area stake modes: BOTH modes (fixed / balance
    // percentage) are selectable and editable RIGHT HERE, bound to the SAME
    // authoritative configuration the Trade Settings tab edits (one model —
    // the two areas can never diverge). The percentage hint shows the
    // effective monetary stake through THE ONE execution formula
    // (getEffectiveBaseStake) — never a second calculation.
    const accountBalance = Number.parseFloat(String(store?.client?.balance ?? '')) || 0;
    const effectiveStake = getEffectiveBaseStake(config as unknown as ContractTypeConfig, accountBalance);
    // Outside the Trading Lab the analysis and configuration stay fully
    // available (Phase 2); execution honestly reports where the engine lives
    // (§7.1) — the Start control is disabled with that exact reason.
    const engineAvailable = Boolean(actions);

    return (
        <div className='bl-tab-body'>
            <div className='bl-grid bl-grid--two'>
                <label className='bl-field'>
                    <FieldLabel>Market</FieldLabel>
                    <select
                        className='bl-field__input bl-field__input--select'
                        value={context.symbol}
                        aria-label='Market'
                        disabled={selectionLocked}
                        onChange={event => setBubbleLabSymbol(event.target.value)}
                    >
                        {context.marketOptions.length === 0 && (
                            <option value={context.symbol}>{context.symbolName || context.symbol}</option>
                        )}
                        {marketGroups.map((group, groupIndex) => {
                            const items = group.options.map(option => (
                                <option key={option.symbol} value={option.symbol}>
                                    {marketOptionLabel(option)}
                                </option>
                            ));
                            return group.label ? (
                                <optgroup key={`${group.label}-${groupIndex}`} label={group.label}>
                                    {items}
                                </optgroup>
                            ) : (
                                items
                            );
                        })}
                        {!context.marketOptions.some(option => option.symbol === context.symbol) && context.symbol && (
                            <option value={context.symbol}>{context.symbolName || context.symbol}</option>
                        )}
                    </select>
                    {/* Contract-scoped catalog (Trading Lab parity): while the
                        provider discovery is in flight the list is empty — the
                        reason is shown instead of an apparently broken select. */}
                    {context.marketListScopedToContract && context.marketOptions.length === 0 && (
                        <span className='bl-field__hint'>
                            Discovering the markets this contract trades — the list appears as soon as the provider
                            answers.
                        </span>
                    )}
                </label>
                <label className='bl-field'>
                    <FieldLabel>Contract / tool</FieldLabel>
                    <select
                        className='bl-field__input bl-field__input--select'
                        value={context.contractType}
                        aria-label='Contract or tool'
                        disabled={selectionLocked}
                        onChange={event => setBubbleLabContract(event.target.value as DigitContractType)}
                    >
                        {context.contractOptions.map(option => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </label>
            </div>

            {usesPrediction && context.predictionOptions.length > 0 && (
                <div className='bl-field'>
                    <FieldLabel>Direction</FieldLabel>
                    <div className='bl-direction-row' role='radiogroup' aria-label='Direction'>
                        {context.predictionOptions.map(option => (
                            <button
                                key={option.value}
                                type='button'
                                role='radio'
                                aria-checked={predictionValue === option.value}
                                disabled={selectionLocked}
                                className={`bl-direction-btn ${predictionValue === option.value ? 'bl-direction-btn--active' : ''}`}
                                onClick={() =>
                                    patchBubbleLabConfig(family, {
                                        prediction: option.value as ContractTypeConfig['prediction'],
                                    })
                                }
                            >
                                {option.label}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {usesBarrier && (
                <div className='bl-field'>
                    <FieldLabel>Digit barrier</FieldLabel>
                    <div className='bl-digit-row' role='radiogroup' aria-label='Digit barrier'>
                        {Array.from({ length: 10 }, (_, digit) => (
                            <button
                                key={digit}
                                type='button'
                                role='radio'
                                aria-checked={context.barrierDigit === digit}
                                disabled={selectionLocked}
                                className={`bl-digit-btn ${context.barrierDigit === digit ? 'bl-digit-btn--active' : ''}`}
                                onClick={() => setBubbleLabBarrierDigit(digit)}
                            >
                                {digit}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            <div className='bl-grid bl-grid--two'>
                {/* PHASE 8 — the stake MODE is selectable in the Trade Area
                    itself; both areas edit ONE authoritative model. */}
                <SelectInput
                    label='Stake basis'
                    value={config.stakeMode}
                    options={STAKE_MODE_OPTIONS}
                    onChange={value =>
                        patchBubbleLabConfig(family, { stakeMode: value as ContractTypeConfig['stakeMode'] })
                    }
                />
                {config.stakeMode === 'percentage' ? (
                    <EditableNumberInput
                        id='bl-trade-stake-pct'
                        label='Stake %'
                        value={config.percentageStake}
                        min={0.01}
                        max={100}
                        step={0.01}
                        onChange={value => patchBubbleLabConfig(family, { percentageStake: value })}
                        // A plain amount — the P/L sign formatter must never
                        // dress a stake as a profit.
                        hint={`≈ ${effectiveStake.toFixed(2)} ${context.currency} per trade`}
                    />
                ) : (
                    <EditableNumberInput
                        id='bl-stake'
                        label={`Stake (${context.currency})`}
                        value={config.baseStake}
                        min={0.01}
                        step={0.01}
                        onChange={value => patchBubbleLabConfig(family, { baseStake: value })}
                    />
                )}
            </div>
            <div className='bl-grid bl-grid--two'>
                {/* Addendum: the authoritative duration controls for THIS
                    contract and market — stored in Bubble Lab's OWN
                    independent configuration. */}
                <DurationFields context={context} idPrefix='bl-trade-duration' />
            </div>

            {contractOption?.has_dedicated_controls && (
                <p className='bl-note' role='note'>
                    {context.contractLabel} has dedicated setup controls in its Trading Lab card. Bubble Lab keeps the
                    shared execution controls above; the tool card itself stays the single source for its specialized
                    settings.
                </p>
            )}

            <div className='bl-actions'>
                {context.session.isRunning ? (
                    <button type='button' className='bl-btn bl-btn--stop' onClick={() => actions?.stop()}>
                        Stop
                    </button>
                ) : engineAvailable ? (
                    <button
                        type='button'
                        className='bl-btn bl-btn--start'
                        disabled={Boolean(context.startBlockReason) || invalidMessages.length > 0 || durationBlocked}
                        title={
                            invalidMessages[0] ||
                            context.startBlockReason ||
                            (durationValidity.ok ? '' : `Not supported: ${durationValidity.reason}.`) ||
                            'Start trading'
                        }
                        onClick={() => {
                            // Improvement A: record the explicit start intent so an
                            // ACCEPTED start opens Stats inside Bubble Lab (never on
                            // rejected starts, purchases or ticks).
                            onStartIntent();
                            actions?.start('bubble_lab');
                        }}
                    >
                        Start
                    </button>
                ) : (
                    // Phase 2: the engine lives with the Trading Lab page (the
                    // established execution policy). Analysis and configuration
                    // stay fully usable here; Start reports the honest path.
                    <button
                        type='button'
                        className='bl-btn bl-btn--start'
                        disabled
                        title='Trading runs on the Trading Lab engine — open the Trading Lab tab to start this session.'
                    >
                        Start
                    </button>
                )}
                {context.session.totalTrades > 0 && !context.session.isRunning && (
                    <button type='button' className='bl-btn bl-btn--ghost' onClick={() => actions?.resetSession()}>
                        Reset session
                    </button>
                )}
            </div>
            {(invalidMessages.length > 0 || durationBlocked) && !context.session.isRunning && (
                <p className='bl-note bl-note--warn' role='alert'>
                    {invalidMessages.length > 0
                        ? 'Fix the highlighted fields — a trade cannot start with an invalid configuration.'
                        : `${context.contractLabel} does not support this duration: ${durationValidity.reason}. Adjust it — Bubble Lab never silently changes your selection.`}
                </p>
            )}
            {adaptationNotice && !context.session.isRunning && (
                <p className='bl-note' role='status'>
                    {adaptationNotice}
                </p>
            )}
            {selectionLocked && (
                <p className='bl-note' role='status'>
                    A Bubble Lab session is running — contract and market selection stay locked to it until you press
                    Stop.
                </p>
            )}
            {context.startBlockReason && !context.session.isRunning && (
                <p className='bl-note bl-note--warn' role='status'>
                    {context.startBlockReason}
                </p>
            )}
            {!engineAvailable && (
                <p className='bl-note' role='status'>
                    Analysis and setup are fully available here. Trading runs on the Trading Lab engine — open the
                    Trading Lab tab to start a session from this configuration.
                </p>
            )}
        </div>
    );
});

// ─── Settings tab ───────────────────────────────────────────────────────

const SettingsTab: React.FC<{
    context: TBubbleLabContext;
    prefs: TBubbleLabPrefs;
    adaptationNotice?: string | null;
}> = ({ context, prefs, adaptationNotice }) => {
    const config = context.config;
    // MASTER PRECISION AUDIT §1 — edits land in Bubble Lab's OWN independent
    // configuration (never the Trading Lab's stored settings).
    const family = context.contractType as DigitContractType;

    // Phase 2 — settings are Bubble Lab's OWN independent configuration;
    // they stay editable from EVERY entry point. (Execution availability is
    // independent of editing: the engine lives with the Trading Lab page.)

    const isRunning = context.session.isRunning;

    return (
        <div className='bl-tab-body'>
            {adaptationNotice && !context.session.isRunning && (
                <p className='bl-note' role='status'>
                    {adaptationNotice}
                </p>
            )}
            <div className='bl-grid bl-grid--two'>
                <SelectInput
                    label='Stake basis'
                    value={config.stakeMode}
                    options={STAKE_MODE_OPTIONS}
                    onChange={value =>
                        patchBubbleLabConfig(family, { stakeMode: value as ContractTypeConfig['stakeMode'] })
                    }
                />
                {config.stakeMode === 'percentage' ? (
                    <EditableNumberInput
                        id='bl-stake-pct'
                        label='Stake %'
                        value={config.percentageStake}
                        min={0.01}
                        max={100}
                        step={0.01}
                        onChange={value => patchBubbleLabConfig(family, { percentageStake: value })}
                    />
                ) : (
                    <EditableNumberInput
                        id='bl-base-stake'
                        label={`Base stake (${context.currency})`}
                        value={config.baseStake}
                        min={0.01}
                        step={0.01}
                        onChange={value => patchBubbleLabConfig(family, { baseStake: value })}
                    />
                )}
            </div>
            <div className='bl-grid bl-grid--two'>
                <EditableNumberInput
                    id='bl-take-profit'
                    label={`Take profit (${context.currency}, 0 = off)`}
                    value={config.takeProfit}
                    min={0}
                    step={0.01}
                    onChange={value => patchBubbleLabConfig(family, { takeProfit: value })}
                />
                <EditableNumberInput
                    id='bl-stop-loss'
                    label={`Stop loss (${context.currency}, 0 = off)`}
                    value={config.stopLoss}
                    min={0}
                    step={0.01}
                    onChange={value => patchBubbleLabConfig(family, { stopLoss: value })}
                />
            </div>
            <div className='bl-grid bl-grid--two'>
                <EditableNumberInput
                    id='bl-trade-limit'
                    label='Trade limit (0 = unlimited)'
                    value={config.tradeLimit}
                    min={0}
                    step={1}
                    integer
                    onChange={value => patchBubbleLabConfig(family, { tradeLimit: value })}
                />
                <SelectInput
                    label='Execution mode'
                    value={config.executionMode}
                    options={EXECUTION_MODE_OPTIONS}
                    disabled={isRunning}
                    onChange={value =>
                        patchBubbleLabConfig(family, { executionMode: value as ContractTypeConfig['executionMode'] })
                    }
                />
            </div>
            <div className='bl-grid bl-grid--two'>
                <SelectInput
                    label='Money management'
                    value={config.mmType}
                    options={MM_OPTIONS}
                    onChange={value => patchBubbleLabConfig(family, { mmType: value as ContractTypeConfig['mmType'] })}
                />
                <EditableNumberInput
                    id='bl-mm-param'
                    label='MM parameter'
                    value={config.mmParam}
                    min={0}
                    step={0.01}
                    onChange={value => patchBubbleLabConfig(family, { mmParam: value })}
                />
            </div>
            <div className='bl-grid bl-grid--two'>
                <SelectInput
                    label='Tick speed'
                    value={config.tickSpeed}
                    options={TICK_SPEED_OPTIONS}
                    disabled={isRunning}
                    onChange={value =>
                        patchBubbleLabConfig(family, { tickSpeed: value as ContractTypeConfig['tickSpeed'] })
                    }
                />
                {/* Addendum: duration is editable HERE too — the same
                    authoritative controls as the Trade tab, stored in Bubble
                    Lab's OWN independent configuration. */}
                <DurationFields context={context} idPrefix='bl-settings-duration' />
            </div>
            <p className='bl-note' role='note'>
                These are Bubble Lab&apos;s own trade settings (MASTER PRECISION AUDIT §1) — stored independently of the
                Trading Lab, applied exactly as configured when Bubble Lab runs. Entry-point, scanner and tool-specific
                options stay in their Trading Lab cards.
            </p>

            {/* ── Premium settlement sounds (follow-up §4; correction 6
                removed the reactive/ambient section entirely). Selections
                never auto-play; previews are explicit user auditions that
                work while automatic audio is OFF; preferences persist with
                Bubble Lab's own storage, separate from the normal Trading
                Lab sound preferences. */}
            <div className='bl-section'>
                <h3 className='bl-section__title'>Settlement Sounds</h3>
                <SwitchRow
                    label='Settlement audio'
                    checked={prefs.settlementAudioEnabled}
                    onChange={checked => updateBubbleLabPrefs({ settlementAudioEnabled: checked })}
                    hint='Play the selected cue once per settled Bubble Lab-owned trade. Off by default.'
                />
                <div className='bl-grid bl-grid--two'>
                    <SelectInput
                        label='Win sound'
                        value={prefs.winSoundId}
                        options={SETTLEMENT_WIN_SOUNDS.map(sound => ({ value: sound.id, label: sound.label }))}
                        onChange={value => updateBubbleLabPrefs({ winSoundId: value })}
                    />
                    <SelectInput
                        label='Loss sound'
                        value={prefs.lossSoundId}
                        options={SETTLEMENT_LOSS_SOUNDS.map(sound => ({ value: sound.id, label: sound.label }))}
                        onChange={value => updateBubbleLabPrefs({ lossSoundId: value })}
                    />
                </div>
                <div className='bl-actions'>
                    <button
                        type='button'
                        className='bl-btn bl-btn--ghost bl-btn--small'
                        onClick={() => playBubbleLabPreview(prefs.winSoundId)}
                    >
                        Preview win sound
                    </button>
                    <button
                        type='button'
                        className='bl-btn bl-btn--ghost bl-btn--small'
                        onClick={() => playBubbleLabPreview(prefs.lossSoundId)}
                    >
                        Preview loss sound
                    </button>
                </div>
            </div>
        </div>
    );
};

// ─── Stats tab (Improvement A: drawer-equivalent live monitoring) ───────
// Three dedicated subviews — Summary, Transactions, Journal — fed by the SAME
// authoritative stores the Trading Lab drawer reads (transactions, journal,
// summary_card). No second accounting model: totals come from the store's own
// statistics reduction (computeTransactionStatistics — the ONE implementation
// the drawer renders), rows are the store's own records, and execution
// dispatches the exact existing authoritative actions. The toolbar (and with
// it the persistent Start/Stop control) stays FIXED above the scrollable
// subview content so scrolling can never hide the only accessible control.
//
// Correction 3 — Bubble Lab presentation-history boundary: "Clear Bubble Lab
// history" sets a persisted epoch marker. Stats render only records inside
// this presentation scope (open obligations ALWAYS remain visible). The
// canonical transaction/journal stores, the broker ledger and the original
// Trading Lab drawer are never touched.

const STATS_TRANSACTION_LIMIT = 120;
const STATS_JOURNAL_LIMIT = 80;

/**
 * Epoch ms of a contract's most recent lifecycle event, using the broker's
 * own stamps (seconds): sell_time for a settled contract, purchase_time
 * otherwise. 0 when the record carries no usable stamp (fail-open — the row
 * stays visible rather than hiding a financial record).
 */
const getContractBoundaryEpoch = (contract: TContractInfo): number => {
    const sellTime = Number((contract as unknown as Record<string, unknown>).sell_time);
    if (Number.isFinite(sellTime) && sellTime > 0) return sellTime * 1000;
    const purchaseTime = Number((contract as unknown as Record<string, unknown>).purchase_time);
    if (Number.isFinite(purchaseTime) && purchaseTime > 0) return purchaseTime * 1000;
    return 0;
};

/**
 * Whether a transaction record is inside Bubble Lab's presentation scope.
 * Unsettled contracts are active obligations — they are ALWAYS visible, even
 * when purchased before the boundary, and their later settlement reconciles
 * into the post-clear reporting scope (settled after the marker → included).
 */
const isContractInBubbleLabScope = (contract: TContractInfo, boundary: number): boolean => {
    if (!boundary) return true;
    if (!contract.is_completed) return true;
    const epoch = getContractBoundaryEpoch(contract);
    return !epoch || epoch >= boundary;
};

/**
 * Epoch ms of a canonical journal message from its GMT date + time stamps.
 * 0 when the stamps are missing/unparseable (fail-open — visible).
 */
const JOURNAL_TIME_RE = /((?:\d{4})-(?:\d{1,2})-(?:\d{1,2}))[ T]+(\d{1,2}):(\d{2}):(\d{2})/;
const getJournalBoundaryEpoch = (item: { date?: unknown; time?: unknown }): number => {
    const dateText = typeof item.date === 'string' ? item.date : '';
    const timeText = typeof item.time === 'string' ? item.time : '';
    const match = JOURNAL_TIME_RE.exec(`${dateText} ${timeText}`);
    if (!match) return 0;
    const [, datePart, hh, mm, ss] = match;
    const [year, month, day] = datePart.split('-').map(Number);
    if (!year || !month || !day) return 0;
    // Journal stamps are GMT — build the epoch in UTC (deterministic across
    // browsers; no locale-dependent Date.parse).
    return Date.UTC(year, month - 1, day, Number(hh), Number(mm), Number(ss));
};

/**
 * Correction 1 — the ONE Summary section: exactly the six drawer metrics,
 * identical labels, ordering, Money formatting and sign coloring as the
 * Trading Lab drawer's StatisticsSummary. No duplicated headings, no second
 * session block, no repeated statistics.
 */
const StatsSummarySubview: React.FC<{
    statistics: {
        total_stake: number;
        total_payout: number;
        number_of_runs: number;
        lost_contracts: number;
        won_contracts: number;
        total_profit: number;
    };
    currency: string;
}> = ({ statistics, currency }) => (
    <div className='bl-section'>
        <h3 className='bl-section__title'>Summary</h3>
        <div className='bl-stats-grid'>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>Total stake</span>
                <span className='bl-stat-card__value'>
                    <Money amount={statistics.total_stake} currency={currency} show_currency />
                </span>
            </div>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>Total payout</span>
                <span className='bl-stat-card__value'>
                    <Money amount={statistics.total_payout} currency={currency} show_currency />
                </span>
            </div>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>No. of runs</span>
                <span className='bl-stat-card__value'>{statistics.number_of_runs}</span>
            </div>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>Contracts lost</span>
                <span className='bl-stat-card__value'>{statistics.lost_contracts}</span>
            </div>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>Contracts won</span>
                <span className='bl-stat-card__value'>{statistics.won_contracts}</span>
            </div>
            <div className='bl-stat-card'>
                <span className='bl-stat-card__label'>Total profit/loss</span>
                <span
                    className={`bl-stat-card__value ${statistics.total_profit > 0 ? 'is-positive' : statistics.total_profit < 0 ? 'is-negative' : ''}`}
                >
                    <Money amount={statistics.total_profit} currency={currency} has_sign show_currency />
                </span>
            </div>
        </div>
    </div>
);

const SELL_REQUEST_TIMEOUT_MS = 10000;

/**
 * MASTER PRECISION AUDIT §5 — functional contract resale, driven by the
 * broker's OWN eligibility answer:
 *   • Sell renders ONLY for an entered, open contract the broker reports as
 *     resale-eligible (is_valid_to_sell) — the EXACT predicates the drawer's
 *     own contract card uses.
 *   • One in-flight request per contract (duplicate submissions impossible);
 *     the guard clears on the authoritative sold/completed update, or after
 *     a bounded timeout, so a lost response can never wedge the button.
 *   • Non-eligible open contracts show the same "Resale not offered" state
 *     as the drawer — no fabricated sale, no silent fallback.
 *   • The sell itself reuses the lab's proven path ({ sell: <contract_id>,
 *     price: 0 } via run-panel onClickSell); rejections are journal-logged
 *     there and settlement/sale updates converge through the canonical
 *     records.
 */
const contractNumber = (value: unknown): number | null => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
};

const settlementText = (contract: TContractInfo, now: number) => {
    const ticks = contractNumber(contract.tick_count);
    if (ticks !== null && ticks > 0) {
        const reported = contractNumber(contract.tick_passed);
        if (reported === null && !Array.isArray(contract.tick_stream)) return 'Waiting for ticks';
        const elapsed = reported ?? getCurrentTick(contract as unknown as Parameters<typeof getCurrentTick>[0]);
        const remaining = Math.max(0, ticks - elapsed);
        return remaining ? remaining + (remaining === 1 ? ' tick left' : ' ticks left') : 'Awaiting settlement';
    }
    const expiry = contractNumber(contract.date_expiry);
    if (expiry === null || expiry <= 0) return null;
    const seconds = Math.max(0, Math.ceil((expiry * 1000 - now) / 1000));
    if (!seconds) return 'Awaiting settlement';
    const min = String(Math.floor(seconds / 60) % 60).padStart(2, '0');
    const sec = String(seconds % 60).padStart(2, '0');
    return (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') + min + ':' + sec + ' to expiry';
};

// Read the trading socket's existing contract traffic. This listener neither
// starts a second broker subscription nor writes to the transaction store.
const StatsTransactionsSubview: React.FC<{ rows: TStatsTransactionRow[]; currency: string; loginid?: string }> = ({
    rows, currency, loginid,
}) => {
    const [now, setNow] = useState(Date.now);
    const api = api_base?.api;
    const [live, setLive] = useState<{ api: typeof api; loginid: typeof loginid; records: Record<string, TContractInfo> }>();
    const openIds = rows.slice(0, STATS_TRANSACTION_LIMIT).filter(row => !row.isCompleted).map(row => row.reference).join(',');
    const hasOpenRows = Boolean(openIds);
    useEffect(() => {
        if (!hasOpenRows) return;
        setNow(Date.now());
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [hasOpenRows]);

    useEffect(() => {
        if (!api || !openIds || !loginid) return;
        const ids = new Set(openIds.split(','));
        let active = true;
        const subscription = api.onMessage?.()?.subscribe((message: unknown) => {
            if (!active || api !== api_base?.api) return;
            const data = ((message as { data?: unknown })?.data ?? message) as {
                proposal_open_contract?: TContractInfo;
            };
            const socketLogin = (api_base.account_info as { loginid?: string })?.loginid;
            if (socketLogin && socketLogin !== loginid) return;
            const contract = data?.proposal_open_contract;
            const id = String(contract?.contract_id);
            if (!contract || !ids.has(id)) return;
            setLive(previous => {
                const records = previous && previous.api === api && previous.loginid === loginid ? previous.records : {};
                const activeRecords = Object.fromEntries(Object.entries(records).filter(([key]) => ids.has(key)));
                return { api, loginid, records: { ...activeRecords, [id]: contract } };
            });
        });
        return () => {
            active = false;
            subscription?.unsubscribe();
        };
    }, [api, loginid, openIds]);

    const renderLiveDetails = (row: TStatsTransactionRow) => {
        const pushed = live && live.api === api && live.loginid === loginid ? live.records[row.reference] : undefined;
        const contract = pushed ?? row.contract;
        if (contract.is_sold || (contract.status && contract.status !== 'open')) return null;
        const countdown = settlementText(contract, now);
        const bid =
            !contract.is_expired && countdown !== 'Awaiting settlement' && isValidToSell(asSharedContractInfo(contract))
                ? contractNumber(contract.bid_price)
                : null;
        const cost = contractNumber(contract.buy_price) ?? contractNumber(row.contract.buy_price);
        const resaleProfit = bid !== null && cost !== null ? bid - cost : null;
        if (!countdown && (bid === null || bid < 0)) return null;
        return (
            <span className='bl-transaction__live-details'>
                {countdown && <span>{countdown}</span>}
                {bid !== null && bid >= 0 && (
                    <span>
                        Resale: <Money amount={bid} currency={currency} show_currency />
                        {resaleProfit !== null && (
                            <> (P/L: <Money amount={resaleProfit} currency={currency} has_sign={resaleProfit !== 0} show_currency />)</>
                        )}
                    </span>
                )}
            </span>
        );
    };

    const [sellingIds, setSellingIds] = useState<string[]>([]);

    // The authoritative sold/completed update clears the in-flight guard;
    // a safety timeout bounds the wait so the action can never wedge.
    useEffect(() => {
        const completed = rows.filter(row => row.isCompleted).map(row => row.key);
        if (!completed.length) return;
        setSellingIds(previous => previous.filter(id => !completed.includes(id)));
    }, [rows]);

    const handleSell = (row: TStatsTransactionRow) => {
        if (!row.canSell || sellingIds.includes(row.key)) return; // duplicate submission guard
        setSellingIds(previous => [...previous, row.key]);
        window.setTimeout(() => {
            setSellingIds(previous => previous.filter(id => id !== row.key));
        }, SELL_REQUEST_TIMEOUT_MS);
        getBubbleLabActions()?.sell(row.reference);
    };

    const visible = rows.slice(0, STATS_TRANSACTION_LIMIT);
    return (
        <div className='bl-transactions'>
            {rows.length === 0 ? (
                <p className='bl-card__empty'>
                    No transactions yet. Every contract purchased by Bubble Lab is listed here — open contracts first,
                    then final results.
                </p>
            ) : (
                <>
                    <div className='bl-transactions__head' aria-hidden='true'>
                        <span>Type</span>
                        <span>Entry / Exit</span>
                        <span>Stake</span>
                        <span>P/L</span>
                    </div>
                    <ul className='bl-transactions__list'>
                        {visible.map(row => (
                            <li
                                key={row.key}
                                className={`bl-transaction ${
                                    row.isCompleted
                                        ? // SIGNED results (MASTER INTEGRATION §2): the row class follows the
                                          // ACTUAL signed settlement profit — wins green, losses red,
                                          // break-even neutral (never rendered as a loss or a win).
                                          row.profit > 0
                                            ? 'bl-transaction--win'
                                            : row.profit < 0
                                              ? 'bl-transaction--loss'
                                              : 'bl-transaction--neutral'
                                        : 'bl-transaction--open'
                                }`}
                            >
                                <span className='bl-transaction__type'>
                                    <span className='bl-transaction__name'>{row.typeName}</span>
                                    <span className='bl-transaction__meta'>
                                        #{row.reference}
                                        {row.market ? ` · ${row.market}` : ''}
                                        {row.purchaseTime ? ` · ${row.purchaseTime}` : ''}
                                    </span>
                                    {!row.isCompleted && row.hasEntered && (
                                        <span className='bl-transaction__sell'>
                                            {row.canSell ? (
                                                <button
                                                    type='button'
                                                    className='bl-btn bl-btn--ghost bl-btn--small'
                                                    disabled={sellingIds.includes(row.key)}
                                                    onClick={() => handleSell(row)}
                                                    title={`Sell contract #${row.reference} at market`}
                                                >
                                                    {sellingIds.includes(row.key) ? 'Selling…' : 'Sell'}
                                                </button>
                                            ) : (
                                                <span className='bl-transaction__no-sell'>Resale not offered</span>
                                            )}
                                        </span>
                                    )}
                                </span>
                                <span className='bl-transaction__spots'>
                                    {row.entrySpot}
                                    {' → '}
                                    {row.isCompleted ? row.exitSpot : '—'}
                                </span>
                                <span className='bl-transaction__stake'>
                                    <Money amount={row.stake} currency={currency} show_currency />
                                </span>
                                <span className='bl-transaction__pl'>
                                    {row.isCompleted ? (
                                        // The broker's authoritative SIGNED settlement profit is passed
                                        // through as-is: Money renders '+' for a win, '−' for a loss and
                                        // no sign for break-even. Passing Math.abs() here would flip
                                        // every loss into a positive-looking amount (MASTER INTEGRATION §2).
                                        <Money
                                            amount={row.profit}
                                            currency={currency}
                                            has_sign={row.profit !== 0}
                                            show_currency
                                        />
                                    ) : (
                                        <span className='bl-transaction__pending'>Open…</span>
                                    )}
                                </span>
                                {!row.isCompleted && renderLiveDetails(row)}
                            </li>
                        ))}
                    </ul>
                    {rows.length > visible.length && (
                        <p className='bl-scope'>
                            Showing the {visible.length} most recent of {rows.length} contracts.
                        </p>
                    )}
                </>
            )}
        </div>
    );
};

const StatsJournalSubview: React.FC<{ messages: TJournalMessage[]; currency: string }> = ({ messages, currency }) => {
    const visible = messages.slice(0, STATS_JOURNAL_LIMIT);
    return (
        <div className='bl-journal'>
            {visible.length === 0 ? (
                <p className='bl-card__empty'>
                    No journal events yet. Purchases, settlements, stop events and notifications appear here in order.
                </p>
            ) : (
                <ul className='bl-event-list'>
                    {visible.map(row => {
                        const severity = getJournalSeverityClass(row.messageType);
                        const text = getJournalRowText(row.message, row.messageType, row.extra, currency);
                        if (!text) return null;
                        return (
                            <li key={row.id} className={`bl-event ${severity}`}>
                                <span className='bl-event__time'>{row.time}</span>
                                <span className='bl-event__detail'>{text}</span>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};

/**
 * Correction 5 — the persistent, execution-state-aware control. ALWAYS
 * rendered in the Stats toolbar (Summary · Transactions · Journal), fixed
 * above the scrolling content, and ALSO rendered on the Histograms tab —
 * BELOW the charts (the user's placement: the charts keep the entire
 * area; Start/Stop sit underneath them, never above). The displayed
 * action comes from the authoritative session snapshot — never from the
 * active tab, an animation or the existence of records. A dispatch shows
 * an honest transient "Starting…"/"Stopping…" state until the controller
 * CONFIRMS the transition (bounded by a safety timeout, so a silent
 * rejection always returns the control to its real state).
 */
const PENDING_DISPATCH_TIMEOUT_MS = 4000;

const PersistentExecutionControl: React.FC<{ context: TBubbleLabContext; onStartIntent: () => void }> = ({
    context,
    onStartIntent,
}) => {
    const actions = getBubbleLabActions();
    const invalidVersion = useInvalidFieldBlocker();
    const invalidBlocked = invalidVersion >= 0 && getInvalidFieldMessages().length > 0;
    const isRunning = context.session.isRunning;
    const [pending, setPending] = useState<'start' | 'stop' | null>(null);
    const pendingTimerRef = useRef<number | null>(null);

    const clearPendingTimer = () => {
        if (pendingTimerRef.current) {
            window.clearTimeout(pendingTimerRef.current);
            pendingTimerRef.current = null;
        }
    };

    // The authoritative state is the ONLY confirmation: once the controller
    // reports the matching transition, the transient dispatch state stands
    // down (idempotent — repeated clicks can never duplicate operations).
    useEffect(() => {
        if (pending === 'stop' && !isRunning) setPending(null);
        if (pending === 'start' && (isRunning || context.startBlockReason)) setPending(null);
    }, [pending, isRunning, context.startBlockReason]);

    useEffect(() => () => clearPendingTimer(), []);

    const dispatchStop = () => {
        clearPendingTimer();
        setPending('stop');
        pendingTimerRef.current = window.setTimeout(() => setPending(null), PENDING_DISPATCH_TIMEOUT_MS);
        actions?.stop();
    };

    const dispatchStart = () => {
        if (!actions) return;
        clearPendingTimer();
        setPending('start');
        pendingTimerRef.current = window.setTimeout(() => setPending(null), PENDING_DISPATCH_TIMEOUT_MS);
        onStartIntent();
        actions.start('bubble_lab');
    };

    if (!actions) return null;

    if (pending === 'start') {
        return (
            <button type='button' className='bl-btn bl-btn--start bl-btn--small' disabled title='Starting…'>
                Starting…
            </button>
        );
    }
    if (pending === 'stop') {
        return (
            <button type='button' className='bl-btn bl-btn--stop bl-btn--small' disabled title='Stopping…'>
                Stopping…
            </button>
        );
    }
    // Idle / confirmed stopped → Start (per the execution-state mapping).
    if (!isRunning) {
        const blocked = invalidBlocked || Boolean(context.startBlockReason);
        return (
            <button
                type='button'
                className='bl-btn bl-btn--start bl-btn--small'
                disabled={blocked}
                title={
                    invalidBlocked ? 'Fix the highlighted fields first.' : context.startBlockReason || 'Start trading'
                }
                onClick={dispatchStart}
            >
                Start
            </button>
        );
    }
    // Running or waiting (entry condition / settlement) → Stop.
    return (
        <button
            type='button'
            className='bl-btn bl-btn--stop bl-btn--small'
            title='Stop the running session'
            onClick={dispatchStop}
        >
            Stop
        </button>
    );
};

/**
 * HISTOGRAMS TAB EXECUTION FOOTER — Start/Stop stays accessible while the
 * user watches the live histograms, rendered BELOW the charts (the user's
 * explicit placement: never above them — the charts keep the whole area
 * and the footer flows underneath, scrolled to like any other content).
 * It hosts the SAME persistent execution control the Stats toolbar uses:
 * identical session-state mapping, pending "Starting…"/"Stopping…" states,
 * invalid-field/start-blocker honouring and the identical action path —
 * starting from here is byte-identical to starting from Trade or Stats,
 * including the recorded start intent. Without lab actions (no execution
 * bridge) it renders nothing — the honest empty state, never a dead
 * button.
 */
const HistogramsExecutionFooter: React.FC<{ context: TBubbleLabContext; onStartIntent: () => void }> = ({
    context,
    onStartIntent,
}) => {
    if (!getBubbleLabActions()) return null;
    return (
        <div className='bl-histograms-exec' role='group' aria-label='Session execution controls'>
            <PersistentExecutionControl context={context} onStartIntent={onStartIntent} />
        </div>
    );
};

// observer: live monitoring means store-driven re-renders — settlements and
// open-contract updates flow in through the authoritative stores themselves.
const StatsTab: React.FC<{
    context: TBubbleLabContext;
    subview: TStatsSubview;
    onSubviewChange: (subview: TStatsSubview) => void;
    onStartIntent: () => void;
    historyBoundary: number;
}> = observer(({ context, subview, onSubviewChange, onStartIntent, historyBoundary }) => {
    const store = useStore();
    const transactions = store?.transactions;
    const journal = store?.journal;
    // Bubble Lab's INDEPENDENT history scope (MASTER PRECISION AUDIT §4):
    // Stats present the contracts Bubble Lab's own runs purchased. The scope
    // filters the SAME authoritative records (no second accounting model);
    // unsettled obligations always stay visible, "Clear Bubble Lab history"
    // resets the scope, and Trading Lab records are never touched.
    const ownedIds = getBubbleLabConfigState().ownedContractIds;
    const ownedSet = useMemo(() => new Set(ownedIds), [ownedIds]);
    const isBubbleScoped = (entry: { type: string; data?: unknown }) =>
        entry.type === transaction_elements.CONTRACT &&
        typeof entry.data === 'object' &&
        Boolean(entry.data) &&
        isBubbleLabOwnedContract(getTransactionIdentity(entry.data as TContractInfo));
    // Correction 3: Bubble Lab renders ONLY records inside its presentation
    // scope (post-"Clear Bubble Lab history"). The scope filters the SAME
    // authoritative records; unsettled obligations always stay visible.
    const scopedTransactions = ((transactions?.transactions || []) as Array<{ type: string; data?: unknown }>).filter(
        entry =>
            ownedSet.size > 0 &&
            isBubbleScoped(entry) &&
            (!historyBoundary || isContractInBubbleLabScope(entry.data as TContractInfo, historyBoundary))
    );
    // The drawer's own six mandatory metrics — computed by THE SAME
    // reduction the drawer's `statistics` getter renders (one shared
    // implementation in the transactions store), applied to the scoped
    // records. Open contracts count only once settled, wins add payout
    // (never net profit as payout), stakes sum buy price.
    const statistics = transactions ? computeTransactionStatistics(scopedTransactions as never) : null;
    const six = {
        total_stake: statistics?.total_stake ?? 0,
        total_payout: statistics?.total_payout ?? 0,
        number_of_runs: statistics?.number_of_runs ?? 0,
        lost_contracts: statistics?.lost_contracts ?? 0,
        won_contracts: statistics?.won_contracts ?? 0,
        total_profit: statistics?.total_profit ?? 0,
    };
    const transactionRows = buildStatsTransactionRows(scopedTransactions as never);
    // MASTER PRECISION AUDIT §5 — resale eligibility refresh: the lab's
    // purchase emissions do not carry the broker's is_valid_to_sell flag, so
    // open scoped contracts are refreshed through the broker's OWN
    // proposal_open_contract answer, routed through the canonical
    // transactions store (identity-based in-place replace — the SAME record
    // the drawer reads; no second accounting model). Bounded + throttled.
    const eligibilityRefreshAtRef = useRef(0);
    useEffect(() => {
        if (subview !== 'transactions' || !transactions || !ownedSet.size) return;
        const openRows = transactionRows.filter(row => !row.isCompleted).slice(0, 5);
        if (!openRows.length) return;
        const now = Date.now();
        if (now - eligibilityRefreshAtRef.current < 8000) return;
        eligibilityRefreshAtRef.current = now;
        openRows.forEach(row => {
            const contractId = Number(row.reference);
            if (!Number.isFinite(contractId) || contractId <= 0) return;
            void Promise.resolve(transactions.refreshContractEligibility(contractId)).catch(() => undefined);
        });
    }, [subview, transactionRows, transactions, ownedSet]);
    const journalMessages: TJournalMessage[] = ((journal?.unfiltered_messages || []) as Array<Record<string, unknown>>)
        .filter(
            item =>
                !historyBoundary || !getJournalBoundaryEpoch(item) || getJournalBoundaryEpoch(item) >= historyBoundary
        )
        .slice(0, STATS_JOURNAL_LIMIT)
        .map(item => ({
            id: String(item.unique_id || `${item.time}-${item.message}`),
            message:
                typeof item.message === 'string'
                    ? item.message
                    : item.message instanceof Error
                      ? item.message.message
                      : String(item.message ?? ''),
            messageType: String(item.message_type || 'success'),
            time: String(item.time || ''),
            extra: (item.extra as Record<string, unknown>) || undefined,
        }));

    return (
        <div className='bl-tab-body'>
            <div className='bl-stats-toolbar'>
                <div className='bl-chip-row' role='radiogroup' aria-label='Stats sections'>
                    {(
                        [
                            { value: 'summary', label: 'Summary' },
                            { value: 'transactions', label: 'Transactions' },
                            { value: 'journal', label: 'Journal' },
                        ] as { value: TStatsSubview; label: string }[]
                    ).map(option => (
                        <button
                            key={option.value}
                            type='button'
                            role='radio'
                            aria-checked={subview === option.value}
                            className={`bl-chip ${subview === option.value ? 'bl-chip--active' : ''}`}
                            onClick={() => onSubviewChange(option.value)}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
                {/* Correction 5: the persistent execution-state-aware control
                    — visible in EVERY subview, fixed above the scroll body. */}
                <PersistentExecutionControl context={context} onStartIntent={onStartIntent} />
            </div>
            <div className='bl-tab-body bl-tab-body--scroll bl-stats-body'>
                {subview === 'summary' && <StatsSummarySubview statistics={six} currency={context.currency} />}
                {subview === 'transactions' && (
                    <StatsTransactionsSubview rows={transactionRows} currency={context.currency} loginid={context.loginid} />
                )}
                {subview === 'journal' && (
                    <StatsJournalSubview messages={journalMessages} currency={context.currency} />
                )}
            </div>
        </div>
    );
});

// ─── Alerts tab (journal-observing) ─────────────────────────────────────

const AlertsTab: React.FC<{
    context: TBubbleLabContext;
    events: TBubbleLabEvent[];
    journalMessages: {
        id: string;
        message: string;
        messageType: string;
        time: string;
    }[];
    filter: TAlertFilter;
    onFilterChange: (filter: TAlertFilter) => void;
    onClear: () => void;
    clearNote: boolean;
    /** MASTER PRECISION AUDIT §6.1 — a running bot's history is protected:
     *  the Clear control is disabled and the underlying handler rejects. */
    clearLocked: boolean;
}> = ({ context, events, journalMessages, filter, onFilterChange, onClear, clearNote, clearLocked }) => {
    const rows = useMemo(() => {
        const eventRows = events.map(event => ({
            key: event.id,
            severity: getEventSeverityClass(event),
            title:
                event.kind === 'settlement'
                    ? `${event.profit !== null && event.profit > 0 ? 'Win' : event.profit !== null && event.profit < 0 ? 'Loss' : 'Settled'} — ${event.contractLabel}`
                    : event.kind === 'started'
                      ? 'Session started'
                      : event.kind === 'stopped'
                        ? 'Session stopped'
                        : 'Bubble Lab',
            detail:
                event.kind === 'settlement' && event.profit !== null
                    ? `${event.profit > 0 ? '+' : ''}${event.profit.toFixed(2)} ${context.currency}`
                    : event.message,
            time: formatClockTime(event.time),
        }));
        const journalRows = journalMessages.map(message => ({
            key: `journal-${message.id}`,
            severity: getJournalSeverityClass(message.messageType),
            title:
                message.messageType === 'error'
                    ? 'Trading Lab error'
                    : message.messageType === 'notify'
                      ? 'Trading Lab notification'
                      : 'Trading Lab',
            detail: message.message,
            time: message.time,
        }));

        const merged = [...eventRows, ...journalRows].sort((a, b) => (a.time < b.time ? 1 : -1));
        if (filter === 'trades') {
            return merged.filter(row => row.severity === 'bl-event--win' || row.severity === 'bl-event--loss');
        }
        if (filter === 'warnings') {
            return merged.filter(row => row.severity === 'bl-event--error' || row.severity === 'bl-event--warning');
        }
        return merged.slice(0, 100);
    }, [events, journalMessages, filter, context.currency]);

    return (
        <div className='bl-tab-body bl-tab-body--scroll'>
            <div className='bl-alerts-toolbar'>
                <div className='bl-chip-row' role='radiogroup' aria-label='Alert filter'>
                    {(
                        [
                            { value: 'all', label: 'All' },
                            { value: 'trades', label: 'Trades' },
                            { value: 'warnings', label: 'Warnings & errors' },
                        ] as { value: TAlertFilter; label: string }[]
                    ).map(option => (
                        <button
                            key={option.value}
                            type='button'
                            role='radio'
                            aria-checked={filter === option.value}
                            className={`bl-chip ${filter === option.value ? 'bl-chip--active' : ''}`}
                            onClick={() => onFilterChange(option.value)}
                        >
                            {option.label}
                        </button>
                    ))}
                </div>
                {/* MASTER PRECISION AUDIT §6.1/§6.2 — Clear Bubble Lab History
                    is a complete history reset, available ONLY while the bot
                    is stopped. Disabled while running/waiting; the handler
                    rejects direct attempts as well. */}
                <button
                    type='button'
                    className='bl-btn bl-btn--ghost bl-btn--small'
                    disabled={clearLocked}
                    title={
                        clearLocked
                            ? 'Stop the running session first — a running bot’s history cannot be cleared.'
                            : 'Reset Bubble Lab’s history, alerts and statistics (broker records stay untouched).'
                    }
                    onClick={onClear}
                >
                    Clear Bubble Lab history
                </button>
            </div>
            {/* Correction 3 §5.6: a concise success indication — shown only
                after the reset operation actually succeeded (the handler runs
                synchronously; live trade monitoring is untouched). */}
            {clearNote && (
                <p className='bl-note bl-note--ok' role='status'>
                    Bubble Lab history cleared. Live monitoring continues; your Trading Lab records are untouched.
                </p>
            )}
            {rows.length === 0 ? (
                <p className='bl-note' role='status'>
                    No events yet. Alerts appear here as the session starts, settles and reports issues.
                </p>
            ) : (
                <ul className='bl-event-list'>
                    {rows.map(row => (
                        <li key={row.key} className={`bl-event ${row.severity}`}>
                            <span className='bl-event__time'>{row.time}</span>
                            <span className='bl-event__title'>{row.title}</span>
                            <span className='bl-event__detail'>{row.detail}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

// ─── Panel ──────────────────────────────────────────────────────────────

const STATUS_TEXT: Record<string, string> = {
    ready: 'Ready',
    running: 'Running',
    waiting: 'Waiting for settlement',
    stopping: 'Stopping',
};

// Tab icons — small line icons matching the approved reference's tab row.
const TAB_ICONS: Record<TTab, React.ReactNode> = {
    trade: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <path
                d='M4 20V10m6 10V4m6 16v-7m4 7H2'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.8'
                strokeLinecap='round'
            />
        </svg>
    ),
    settings: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <circle cx='12' cy='12' r='3.2' fill='none' stroke='currentColor' strokeWidth='1.8' />
            <path
                d='M12 2.8v3m0 12.4v3M2.8 12h3m12.4 0h3M5.5 5.5l2.1 2.1m8.8 8.8 2.1 2.1m0-13-2.1 2.1m-8.8 8.8-2.1 2.1'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.8'
                strokeLinecap='round'
            />
        </svg>
    ),
    stats: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <path d='M5 20V14m7 6V8m7 12V4' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' />
        </svg>
    ),
    alerts: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <path
                d='M6 16v-5a6 6 0 1 1 12 0v5l1.5 2.5H4.5L6 16z'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.8'
                strokeLinejoin='round'
            />
            <path d='M10 21a2 2 0 0 0 4 0' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' />
        </svg>
    ),
    histograms: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <path
                d='M4 20V12m5.3 8V6m5.4 14v-6m5.3 6V9'
                fill='none'
                stroke='currentColor'
                strokeWidth='1.8'
                strokeLinecap='round'
            />
        </svg>
    ),
    // Digit Helper — a distribution ring: the digit-circle motif of the
    // section it opens (same line-icon language as the other tabs).
    digit_helper: (
        <svg viewBox='0 0 24 24' aria-hidden='true'>
            <circle cx='12' cy='12' r='8.2' fill='none' stroke='currentColor' strokeWidth='1.8' />
            <circle cx='12' cy='12' r='3.2' fill='none' stroke='currentColor' strokeWidth='1.8' />
        </svg>
    ),
};

const BubblePanel: React.FC<{
    context: TBubbleLabContext | null;
    expression: TExpression;
    pinned: boolean;
    statusKey: string;
    tab: TTab;
    onTabChange: (tab: TTab) => void;
    onStartIntent: () => void;
    statsSubview: TStatsSubview;
    onStatsSubviewChange: (subview: TStatsSubview) => void;
    historyBoundary: number;
    prefs: TBubbleLabPrefs;
    unread: number;
    filter: TAlertFilter;
    journalMessages: {
        id: string;
        message: string;
        messageType: string;
        time: string;
    }[];
    events: TBubbleLabEvent[];
    maximized: boolean;
    headerRef: React.MutableRefObject<HTMLDivElement | null>;
    onHeaderPointerDown: (event: React.PointerEvent) => void;
    onPinToggle: () => void;
    onMaximizeToggle: () => void;
    onMinimize: () => void;
    onClose: () => void;
    onFilterChange: (filter: TAlertFilter) => void;
    onClearEvents: () => void;
    clearNote: boolean;
    clearLocked: boolean;
    /** Contract ⇄ market ⇄ duration adaptation notice (Trading Lab parity):
     *  the visible record of an automatic adaptation — market moved onto the
     *  contract's own list, duration re-aligned to the market's capability.
     *  Null when nothing was adapted. */
    adaptationNotice: string | null;
    /** MOBILE RESIZING ADDENDUM — the panel's live adaptive layout tiers
     *  (width: normal | narrow | tiny | micro, height: comfortable | short |
     *  mini) driving the compact/adaptive layout classes. Pure presentation:
     *  they never reset configuration, trades, statistics or alerts, and they
     *  never change the user's chosen panel geometry. */
    widthTier: TPanelWidthTier;
    heightTier: TPanelHeightTier;
    isDragging: boolean;
    reducedMotion: boolean;
    keyboardMove: (dx: number, dy: number) => void;
}> = ({
    context,
    expression,
    pinned,
    statusKey,
    tab,
    onTabChange,
    onStartIntent,
    statsSubview,
    onStatsSubviewChange,
    historyBoundary,
    prefs,
    unread,
    filter,
    journalMessages,
    events,
    maximized,
    headerRef,
    onHeaderPointerDown,
    onPinToggle,
    onMaximizeToggle,
    onMinimize,
    onClose,
    onFilterChange,
    onClearEvents,
    clearNote,
    clearLocked,
    adaptationNotice,
    widthTier,
    heightTier,
    isDragging,
    reducedMotion,
    keyboardMove,
}) => {
    const tabs: { id: TTab; label: string }[] = [
        { id: 'trade', label: 'Trade' },
        { id: 'settings', label: 'Settings' },
        { id: 'stats', label: 'Stats' },
        { id: 'alerts', label: `Alerts${unread > 0 ? ` (${unread})` : ''}` },
        // MASTER INTEGRATION §5.1 — the Histograms section sits immediately
        // AFTER Alerts (final order: Trade · Settings · Stats · Alerts ·
        // Histograms); same visual treatment as the established sections.
        { id: 'histograms', label: 'Histograms' },
        // DIGIT HELPER ADDENDUM — immediately AFTER Histograms, exactly the
        // arrangement the Digit Helper brief fixes (Trade · Settings · Stats
        // · Alerts · Histograms · Digit Helper). Same tab row, same active
        // behavior, same compact-menu mapping — nothing about the existing
        // navigation changes.
        { id: 'digit_helper', label: 'Digit Helper' },
    ];

    // ── Compact navigation (micro width tier, MOBILE RESIZING ADDENDUM) ──
    // Below 220 px the conventional tab row is replaced by a single entry
    // point plus a floating menu so all four sections AND the window actions
    // stay reachable at extremely small sizes. Opening or closing the menu —
    // or switching sections inside it — NEVER changes the user's chosen
    // panel geometry, and the active section + its subview state survive the
    // transition untouched (they live above this component).
    const [sectionMenuOpen, setSectionMenuOpen] = useState(false);
    useEffect(() => {
        // Growing back to the conventional tab row retires the floating menu.
        if (widthTier !== 'micro') setSectionMenuOpen(false);
    }, [widthTier]);

    // Inclusive tier classes: every tier keeps the compaction of the wider
    // ones (micro ⊃ tiny ⊃ narrow), so spacing, grids and controls collapse
    // progressively instead of jumping.
    const widthTierClasses =
        widthTier === 'normal'
            ? ''
            : widthTier === 'narrow'
              ? 'bl-panel--narrow'
              : widthTier === 'tiny'
                ? 'bl-panel--narrow bl-panel--tiny'
                : 'bl-panel--narrow bl-panel--tiny bl-panel--micro';
    const heightTierClasses =
        heightTier === 'comfortable'
            ? ''
            : heightTier === 'short'
              ? 'bl-panel--short'
              : 'bl-panel--short bl-panel--mini';

    return (
        <section
            className={`bl-panel ${maximized ? 'bl-panel--max' : ''} ${widthTierClasses} ${heightTierClasses} ${isDragging ? 'bl-panel--dragging' : ''} ${reducedMotion ? 'bl-panel--reduced' : ''}`}
            role='dialog'
            aria-label='Bubble Lab trading assistant'
        >
            <div
                className='bl-panel__header'
                ref={headerRef}
                onPointerDown={onHeaderPointerDown}
                onKeyDown={event => {
                    if (event.key === 'ArrowLeft') keyboardMove(-12, 0);
                    else if (event.key === 'ArrowRight') keyboardMove(12, 0);
                    else if (event.key === 'ArrowUp') keyboardMove(0, -12);
                    else if (event.key === 'ArrowDown') keyboardMove(0, 12);
                }}
            >
                <span className='bl-panel__mascot'>
                    <img src={MASCOT_SPRITES[expression]} alt='' draggable={false} />
                </span>
                <span className='bl-panel__title-wrap'>
                    <span className='bl-panel__title'>Bubble Lab</span>
                    <span className={`bl-panel__status bl-panel__status--${statusKey}`}>
                        {STATUS_TEXT[statusKey] || 'Ready'}
                    </span>
                </span>
                <span
                    className='bl-panel__controls'
                    // Window controls are independent of the drag gesture (§3):
                    // a press here must never start a drag, and the header's
                    // pointer capture must never swallow the controls' click.
                    onPointerDown={event => event.stopPropagation()}
                >
                    <button
                        type='button'
                        className={`bl-panel__control ${pinned ? 'bl-panel__control--active' : ''}`}
                        aria-pressed={pinned}
                        aria-label={pinned ? 'Unpin position' : 'Pin position'}
                        title={pinned ? 'Unpin position' : 'Pin position'}
                        onClick={onPinToggle}
                    >
                        <svg viewBox='0 0 24 24' aria-hidden='true'>
                            <path
                                d='M9 4h6l-1 6 3 3H7l3-3-1-6zM12 13v7'
                                fill='none'
                                stroke='currentColor'
                                strokeWidth='1.8'
                                strokeLinecap='round'
                                strokeLinejoin='round'
                            />
                        </svg>
                    </button>
                    <button
                        type='button'
                        className='bl-panel__control'
                        aria-pressed={maximized}
                        aria-label={maximized ? 'Restore size' : 'Maximize size'}
                        title={maximized ? 'Restore size' : 'Maximize size'}
                        onClick={onMaximizeToggle}
                    >
                        {maximized ? (
                            <svg viewBox='0 0 24 24' aria-hidden='true'>
                                <path d='M8 8h8v8H8z' fill='none' stroke='currentColor' strokeWidth='1.8' />
                                <path
                                    d='M5 5h6M5 5v6M19 19h-6m6 0v-6'
                                    fill='none'
                                    stroke='currentColor'
                                    strokeWidth='1.8'
                                    strokeLinecap='round'
                                />
                            </svg>
                        ) : (
                            <svg viewBox='0 0 24 24' aria-hidden='true'>
                                <rect
                                    x='5'
                                    y='6'
                                    width='14'
                                    height='12'
                                    rx='1.5'
                                    fill='none'
                                    stroke='currentColor'
                                    strokeWidth='1.8'
                                />
                            </svg>
                        )}
                    </button>
                    <button
                        type='button'
                        className='bl-panel__control'
                        aria-label='Minimize to mascot'
                        title='Minimize'
                        onClick={onMinimize}
                    >
                        <svg viewBox='0 0 24 24' aria-hidden='true'>
                            <path
                                d='M5 12h14'
                                fill='none'
                                stroke='currentColor'
                                strokeWidth='1.8'
                                strokeLinecap='round'
                            />
                        </svg>
                    </button>
                    <button
                        type='button'
                        className='bl-panel__control bl-panel__control--close'
                        aria-label='Close Bubble Lab (stops its session)'
                        title='Close'
                        onClick={onClose}
                    >
                        <svg viewBox='0 0 24 24' aria-hidden='true'>
                            <path
                                d='M6 6l12 12M18 6L6 18'
                                fill='none'
                                stroke='currentColor'
                                strokeWidth='1.8'
                                strokeLinecap='round'
                            />
                        </svg>
                    </button>
                </span>
            </div>

            {context && widthTier !== 'micro' && (
                <div className='bl-panel__tabs' role='tablist' aria-label='Bubble Lab sections'>
                    {tabs.map(item => (
                        <button
                            key={item.id}
                            type='button'
                            role='tab'
                            aria-selected={tab === item.id}
                            title={item.label}
                            className={`bl-panel__tab ${tab === item.id ? 'bl-panel__tab--active' : ''}`}
                            onClick={event => {
                                onTabChange(item.id);
                                // NAV ROW PARITY WITH THE APP HEADER: the tab
                                // strip is a single never-wrapping row that
                                // extends beyond the panel's edge when narrow.
                                // Clicking a tab exposes it — scrolling the row
                                // toward the clicked side (left OR right) keeps
                                // the following/preceding navigation revealed,
                                // exactly like the site's own header menu. The
                                // row never grows taller, so nothing below it
                                // (the histogram charts included) is ever pushed
                                // downward during a resize. Nearest-only on both
                                // axes: no unintended ancestor scrolling.
                                const el = event.currentTarget;
                                if (typeof el.scrollIntoView === 'function') {
                                    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
                                }
                            }}
                        >
                            <span className='bl-panel__tab-icon'>{TAB_ICONS[item.id]}</span>
                            {/* Addendum: the label collapses to icon-only at very
                                small panel widths (CSS) — every section (Trade
                                Settings, Stats, Alerts) stays reachable at any
                                usable size. */}
                            <span className='bl-panel__tab-label'>{item.label}</span>
                        </button>
                    ))}
                </div>
            )}

            {/* MOBILE RESIZING ADDENDUM — compact navigation at extremely
                small widths. One always-visible entry point opens a floating
                menu with the four sections AND the window actions (whose
                header buttons collapse at this size): nothing becomes
                unreachable, and no interaction here resizes the panel. */}
            {context && widthTier === 'micro' && (
                <div className='bl-panel__sectionnav'>
                    <button
                        type='button'
                        className='bl-panel__sectionnav-toggle'
                        aria-expanded={sectionMenuOpen}
                        aria-label={sectionMenuOpen ? 'Hide sections menu' : 'Show sections menu'}
                        title='Sections'
                        onClick={() => setSectionMenuOpen(open => !open)}
                    >
                        <svg viewBox='0 0 24 24' aria-hidden='true'>
                            <path
                                d='M4 7h16M4 12h16M4 17h16'
                                fill='none'
                                stroke='currentColor'
                                strokeWidth='1.8'
                                strokeLinecap='round'
                            />
                        </svg>
                        <span className='bl-panel__sectionnav-current'>
                            {tabs.find(item => item.id === tab)?.label || 'Menu'}
                        </span>
                    </button>
                    {sectionMenuOpen && (
                        <div className='bl-section-menu' aria-label='Bubble Lab sections menu'>
                            {tabs.map(item => (
                                <button
                                    key={item.id}
                                    type='button'
                                    className={`bl-section-menu__item ${tab === item.id ? 'bl-section-menu__item--active' : ''}`}
                                    aria-current={tab === item.id || undefined}
                                    onClick={() => {
                                        onTabChange(item.id);
                                        setSectionMenuOpen(false);
                                    }}
                                >
                                    <span className='bl-panel__tab-icon'>{TAB_ICONS[item.id]}</span>
                                    <span className='bl-section-menu__label'>{item.label}</span>
                                </button>
                            ))}
                            <div className='bl-section-menu__divider' />
                            <button
                                type='button'
                                className='bl-section-menu__item bl-section-menu__item--action'
                                onClick={() => {
                                    onPinToggle();
                                    setSectionMenuOpen(false);
                                }}
                            >
                                {pinned ? 'Unpin position' : 'Pin position'}
                            </button>
                            <button
                                type='button'
                                className='bl-section-menu__item bl-section-menu__item--action'
                                onClick={() => {
                                    onMaximizeToggle();
                                    setSectionMenuOpen(false);
                                }}
                            >
                                {maximized ? 'Restore size' : 'Maximize size'}
                            </button>
                            <button
                                type='button'
                                className='bl-section-menu__item bl-section-menu__item--action'
                                onClick={() => {
                                    setSectionMenuOpen(false);
                                    onMinimize();
                                }}
                            >
                                Minimize to mascot
                            </button>
                        </div>
                    )}
                </div>
            )}

            <div className='bl-panel__body'>
                <div className='bl-panel__main'>
                    {!context ? (
                        <p className='bl-note bl-note--warn' role='status'>
                            Sign in to a trading account to use Bubble Lab — live market analysis, configuration and
                            sections are available in every app section once the account context is ready.
                        </p>
                    ) : (
                        <>
                            {tab === 'trade' && (
                                <TradeTab
                                    context={context}
                                    onStartIntent={onStartIntent}
                                    adaptationNotice={adaptationNotice}
                                />
                            )}
                            {tab === 'settings' && (
                                <SettingsTab context={context} prefs={prefs} adaptationNotice={adaptationNotice} />
                            )}
                            {tab === 'stats' && (
                                <StatsTab
                                    context={context}
                                    subview={statsSubview}
                                    onSubviewChange={onStatsSubviewChange}
                                    onStartIntent={onStartIntent}
                                    historyBoundary={historyBoundary}
                                />
                            )}
                            {tab === 'alerts' && (
                                <AlertsTab
                                    context={context}
                                    events={events}
                                    journalMessages={journalMessages}
                                    filter={filter}
                                    onFilterChange={onFilterChange}
                                    onClear={onClearEvents}
                                    clearNote={clearNote}
                                    clearLocked={clearLocked}
                                />
                            )}
                            {tab === 'histograms' && (
                                <>
                                    <BubbleLabHistograms context={context} />
                                    {/* EXECUTION FOOTER — Start/Stop BELOW the
                                        charts (the user's placement: never
                                        above). Same persistent control as the
                                        Stats toolbar — identical state
                                        mapping and action path. */}
                                    <HistogramsExecutionFooter
                                        context={context}
                                        onStartIntent={onStartIntent}
                                    />
                                </>
                            )}
                            {tab === 'digit_helper' && (
                                // DIGIT HELPER ADDENDUM — the dedicated Live
                                // Digit Distribution view. Self-contained:
                                // eligibility gate + market-keyed stream
                                // provider live inside BubbleLabDigitHelper;
                                // the section owns no trade logic and never
                                // touches the user's selection.
                                <BubbleLabDigitHelper context={context} />
                            )}
                        </>
                    )}
                </div>
                {/* HISTOGRAM-FOCUSED VIEW — on the Histograms tab the rail
                    steps aside so the histograms get the ENTIRE viewing area;
                    the section tabs above remain the navigation in and out
                    (pure presentation — no data, session or configuration
                    impact). The Digit Helper tab receives the same
                    presentation-only treatment: its ten digit circles are a
                    focused live view of the same kind. */}
                {context && tab !== 'histograms' && tab !== 'digit_helper' && (
                    <aside className='bl-panel__rail' aria-label='Live performance and recent events'>
                        <div className='bl-card'>
                            <h3 className='bl-card__title'>Live performance</h3>
                            <div className='bl-card__row'>
                                <span>Net P/L</span>
                                <strong
                                    className={
                                        context.session.sessionPnl > 0
                                            ? 'is-positive'
                                            : context.session.sessionPnl < 0
                                              ? 'is-negative'
                                              : ''
                                    }
                                >
                                    {formatMoney(context.session.sessionPnl, context.currency)}
                                </strong>
                            </div>
                            <div className='bl-card__row'>
                                <span>Wins</span>
                                <strong className='is-positive'>{context.session.wins}</strong>
                            </div>
                            <div className='bl-card__row'>
                                <span>Losses</span>
                                <strong className='is-negative'>{context.session.losses}</strong>
                            </div>
                            <div className='bl-card__row'>
                                <span>Trades</span>
                                <strong>{context.session.totalTrades}</strong>
                            </div>
                            <div className='bl-card__row'>
                                <span>Contract</span>
                                <strong>{context.contractLabel}</strong>
                            </div>
                            <div className='bl-card__row'>
                                <span>Market</span>
                                <strong>{context.symbolName || context.symbol}</strong>
                            </div>
                        </div>
                        <div className='bl-card'>
                            <h3 className='bl-card__title'>Recent events</h3>
                            {events.length === 0 ? (
                                <p className='bl-card__empty'>No events yet.</p>
                            ) : (
                                <ul className='bl-event-list bl-event-list--compact'>
                                    {events.slice(0, 6).map(event => (
                                        <li key={event.id} className={`bl-event ${getEventSeverityClass(event)}`}>
                                            <span className='bl-event__time'>{formatClockTime(event.time)}</span>
                                            <span className='bl-event__detail'>
                                                {event.kind === 'settlement' && event.profit !== null
                                                    ? `${event.profit > 0 ? '+' : ''}${event.profit.toFixed(2)} ${context.currency}`
                                                    : event.message || event.kind}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </aside>
                )}
            </div>
        </section>
    );
};

// ─── Overlay root ───────────────────────────────────────────────────────

const MASCOT_SIZE_DEFAULT = 76;
const PANEL_WIDTH_DEFAULT = 720;
const PANEL_HEIGHT_DEFAULT = 530;
const PANEL_MARGIN = 12;
/** MOBILE RESIZING ADDENDUM — the configured minimum panel size (420×360)
 *  and the old 240×180 viewport floor are GONE. The user may shrink the
 *  panel continuously in both directions; the layout adapts instead of
 *  blocking the gesture (width tiers: normal → narrow → tiny → micro,
 *  height tiers: comfortable → short → mini; CSS + compact navigation).
 *
 *  PANEL_*_FLOOR is NOT a preferred minimum — it is the FUNCTIONAL floor:
 *  the smallest box in which the bottom-right resize handle and the compact
 *  section-menu entry stay physically operable. Below it the handle could
 *  no longer be grabbed, stranding the window at a size that could never be
 *  changed again. It is far below every previous limit and itself yields to
 *  the usable viewport on ultra-small windows. */
const PANEL_WIDTH_FLOOR = 96;
const PANEL_HEIGHT_FLOOR = 72;

/** Viewport-aware effective minimum size: the functional floor applies while
 *  the window can hold it; below that the usable viewport is the limit. */
const getEffectiveMinSize = () => {
    const usableWidth = Math.max(0, window.innerWidth - PANEL_MARGIN * 2);
    const usableHeight = Math.max(0, window.innerHeight - PANEL_MARGIN * 2);
    return {
        width: Math.min(PANEL_WIDTH_FLOOR, usableWidth),
        height: Math.min(PANEL_HEIGHT_FLOOR, usableHeight),
    };
};

/** Adaptive layout tiers (MOBILE RESIZING ADDENDUM). Derived from the
 *  panel's OWN live box on both axes — recalculated on every resize frame,
 *  they drive the CSS classes that progressively compact the header,
 *  navigation and body as space diminishes. Pure presentation: resizing and
 *  navigating never touch trades, configuration, statistics, alerts or the
 *  user's geometry. */
type TPanelWidthTier = 'normal' | 'narrow' | 'tiny' | 'micro';
type TPanelHeightTier = 'comfortable' | 'short' | 'mini';

const BubbleLabOverlay: React.FC = observer(() => {
    const store = useStore();
    const journal = store?.journal;
    const enabled = useSyncExternalStore(subscribeBubbleLabEnabled, isBubbleLabEnabled, () => false);
    const prefs = useSyncExternalStore(subscribeBubbleLabPrefs, getBubbleLabPrefs, () => ({
        mascotX: null,
        mascotY: null,
        panelX: null,
        panelY: null,
        panelWidth: null,
        panelHeight: null,
        maximized: false,
        pinned: false,
        lastTab: 'trade',
        lastReadEventTime: 0,
        historyResetAt: 0,
        settlementAudioEnabled: false,
        winSoundId: 'bl-win-01',
        lossSoundId: 'bl-loss-01',
    }));
    const bridgeContext = useSyncExternalStore(subscribeBubbleLab, getBubbleLabContext, () => null);
    // Bridge mount state is reactive (register/unregister notify subscribers);
    // it decides whether the live lab context or the STANDALONE context rules.
    const labMounted = useSyncExternalStore(subscribeBubbleLab, isBubbleLabMounted, () => false);
    // PHASE 2 — INDEPENDENT INITIALIZATION: outside the lab (fresh session,
    // Bot Builder, TradingView, any section) the standalone context provides
    // the SAME canonical trading context from the app's shared infrastructure
    // — Bubble Lab's sections, live market analysis and configuration are
    // fully available WITHOUT ever opening the Trading Lab. Execution stays
    // with the lab engine (the established policy) and Start honestly says so.
    const standaloneContext = useBubbleLabStandaloneContext(enabled && !labMounted);
    const context = (labMounted ? bridgeContext : null) ?? standaloneContext ?? bridgeContext;
    const events = useSyncExternalStore(subscribeBubbleLab, getBubbleLabEvents, () => []);
    // Bubble Lab's OWN independent configuration state (MASTER PRECISION
    // AUDIT §1) — subscribing keeps the overlay reactive to owned-history
    // changes (Stats scope, Clear history) without re-rendering on every
    // unrelated store update.
    const blConfigState = useSyncExternalStore(
        subscribeBubbleLabConfig,
        getBubbleLabConfigState,
        getEmptyBubbleLabConfigState
    );
    // The independent history scope lives in the store's state — referencing
    // it here keeps every scope consumer reactive to purchases and clears.
    void blConfigState.ownedContractIds.length;

    // ── Contract ⇄ market ⇄ duration adaptation (Trading Lab parity) ──
    // The lab card reconciles its own selection whenever the contract or
    // market changes: the market list is the contract's own scoped list, and
    // the duration is re-aligned to the market's advertised capability WITH A
    // VISIBLE notice (reconcileBoomCrashDuration). Bubble Lab's independent
    // selection now applies the SAME policy through the pure adaptation
    // decisions, driven by the lab's published context:
    //
    //   • marketListScopedToContract + marketOptions → the market moves onto
    //     the contract's own list when the current selection is not on it
    //     (never while a run has the selection locked);
    //   • durationSupport → the committed duration is re-aligned when it is
    //     not valid for the current contract + market (unit still offered →
    //     nearest valid value; unit gone → the market's advertised minimum);
    //   • Boom/Crash executions additionally get the market identity stamped
    //     (boomCrashDurationMarketSymbol) exactly like the lab's own patch.
    //
    // The reconciliation fires ONLY on selection/capability changes — a
    // user-committed invalid duration is never rewritten under the user (the
    // draft-validation gate still blocks Start until it is corrected). Every
    // adaptation is announced through `adaptationNotice` — nothing is silent.
    const [adaptationNotice, setAdaptationNotice] = useState<string | null>(null);
    // The adaptation record stays readable: a follow-up reconciliation pass
    // (which judged the ALREADY-adapted selection and changed nothing) must
    // never erase the announcement of the change itself. A bounded timer owns
    // the notice lifetime instead (visible, never a permanent residue).
    const adaptationNoticeTimerRef = useRef<number | null>(null);
    useEffect(
        () => () => {
            if (adaptationNoticeTimerRef.current) window.clearTimeout(adaptationNoticeTimerRef.current);
        },
        []
    );
    const adaptationContextRef = useRef<TBubbleLabContext | null>(null);
    adaptationContextRef.current = context;
    const adaptationConfigRef = useRef(blConfigState);
    adaptationConfigRef.current = blConfigState;
    const adaptationKey = useMemo(() => {
        if (!context || context.selectionLocked) return null;
        return JSON.stringify([
            context.contractType,
            context.symbol,
            context.marketListScopedToContract
                ? (context.marketOptions || []).map(option => `${option.symbol}:${option.status || ''}`)
                : null,
            context.durationSupport ?? null,
        ]);
    }, [context]);
    const lastAdaptationKeyRef = useRef<string | null>(null);
    const lastAdaptedSymbolRef = useRef<string | null>(null);
    useEffect(() => {
        if (!adaptationKey) return; // locked run or no context — never adapt underneath a session
        if (lastAdaptationKeyRef.current === adaptationKey) return; // selection/capability unchanged
        lastAdaptationKeyRef.current = adaptationKey;
        const ctx = adaptationContextRef.current;
        if (!ctx) return;
        const notices: string[] = [];
        // 1) Contract-scoped market list: a selection outside the contract's
        //    own markets moves onto the list's first tradable market.
        let marketAdapted = false;
        if (ctx.marketListScopedToContract) {
            const adaptation = adaptBubbleLabMarketToContract({
                scopedList: ctx.marketOptions || [],
                currentSymbol: ctx.symbol,
                contractLabel: ctx.contractLabel,
            });
            if (adaptation.kind === 'update') {
                setBubbleLabSymbol(adaptation.symbol);
                notices.push(adaptation.notice);
                marketAdapted = true;
            }
        }
        // 2) Duration reconciliation — skipped in the pass that moved the
        //    market: the next publish carries the NEW market's capability,
        //    and the reconciliation must judge against that one.
        if (!marketAdapted) {
            const support = ctx.durationSupport;
            if (support && !support.hidden && (support.units || []).length) {
                const family = ctx.contractType as DigitContractType;
                const familyConfig = adaptationConfigRef.current.configs[family];
                const reconciliation = reconcileBubbleLabDuration({
                    support,
                    value: ctx.config.purchaseDuration,
                    unit: ctx.config.durationUnit,
                    stampSymbol: ctx.marketListScopedToContract ? ctx.symbol : undefined,
                    currentStamp: familyConfig?.boomCrashDurationMarketSymbol,
                    selectionChanged:
                        lastAdaptedSymbolRef.current !== null && lastAdaptedSymbolRef.current !== ctx.symbol,
                    marketName: ctx.symbolName,
                });
                if (reconciliation.kind === 'update') {
                    // The adaptation units/values come from the lab's own
                    // published capability (valid DurationUnits); the patch
                    // shape mirrors the lab's reconcileBoomCrashDuration patch.
                    patchBubbleLabConfig(family, reconciliation.patch as unknown as Partial<ContractTypeConfig>);
                    if (reconciliation.notice) notices.push(reconciliation.notice);
                }
            }
        }
        lastAdaptedSymbolRef.current = ctx.symbol;
        if (notices.length) {
            setAdaptationNotice(notices.join(' '));
            if (adaptationNoticeTimerRef.current) window.clearTimeout(adaptationNoticeTimerRef.current);
            adaptationNoticeTimerRef.current = window.setTimeout(() => setAdaptationNotice(null), 6000);
        }
        // Zero-notice passes leave the previous announcement untouched — the
        // timer above owns its lifetime.
    }, [adaptationKey]);

    // ── BIDIRECTIONAL SYNC §3.2 — Trading Lab → Bubble Lab SELECTION ──
    // When the lab user changes the Trading Lab's own selection (active card,
    // page market or shared digit barrier), Bubble Lab's UNLOCKED editable
    // selection follows the change. Strictly change-event driven: the FIRST
    // observed labSelection is only remembered (never retro-applied — an
    // existing Bubble Lab selection is not yanked on mount), and a selection
    // locked by a bubble-origin run is NEVER retargeted (§3.4). A change
    // observed WHILE locked stays PENDING: the remembered key is not
    // consumed, so the next unlocked publish (which still carries the lab's
    // selection) applies it — the run keeps its target until it stops, then
    // the recorded change lands. Contract-scoped lists and duration
    // capability are reconciled by the established adaptation effect above —
    // exactly like a manual selection inside Bubble Lab. Selection never
    // flows bubble→lab (§3.3: Bubble Lab edits reflect configuration, not
    // the lab's active card).
    const lastLabSelectionKeyRef = useRef<string | null>(null);
    const labSelection = context?.labSelection;
    const selectionLocked = Boolean(context?.selectionLocked);
    useEffect(() => {
        if (!labSelection) return;
        const key = JSON.stringify(labSelection);
        if (lastLabSelectionKeyRef.current === null) {
            // First observation after mount — remembered, never applied.
            lastLabSelectionKeyRef.current = key;
            return;
        }
        if (lastLabSelectionKeyRef.current === key) return;
        // PHASE 3/4 — source-aware sync: only a DELIBERATE user action on the
        // lab moves Bubble Lab's selection. A programmatic/external lab change
        // (a Bot Builder start clobbering chart_store.symbol via updateSymbol,
        // or the lab's own scanner/automation switches) is REMEMBERED ONLY —
        // never applied now and never replayed later: an unrelated trading
        // operation must not overwrite Bubble Lab's analytical selections.
        if (!labSelection.userInitiated) {
            lastLabSelectionKeyRef.current = key;
            return;
        }
        if (selectionLocked) return; // deliberate change stays pending — re-evaluated on the next unlocked publish
        lastLabSelectionKeyRef.current = key;
        const family = labSelection.contractType as DigitContractType;
        if (family) setBubbleLabContract(family);
        if (labSelection.symbol) setBubbleLabSymbol(labSelection.symbol);
        setBubbleLabBarrierDigit(labSelection.barrierDigit);
    }, [labSelection, selectionLocked]);

    const [surface, setSurface] = useState<TSurface>('collapsed');
    const [tab, setTab] = useState<TTab>((prefs.lastTab as TTab) || 'trade');
    const [statsSubview, setStatsSubview] = useState<TStatsSubview>('summary');
    const [filter, setFilter] = useState<TAlertFilter>('all');
    const [expression, setExpression] = useState<TExpression>('idle');
    const [isDragging, setIsDragging] = useState(false);
    const [mascotPos, setMascotPos] = useState<{ x: number; y: number } | null>(null);
    const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
    const [panelSize, setPanelSize] = useState<{ width: number; height: number }>({
        width: PANEL_WIDTH_DEFAULT,
        height: PANEL_HEIGHT_DEFAULT,
    });
    const [reducedMotion, setReducedMotion] = useState(isBubbleLabReducedMotion);

    // Ref mirrors for handlers that must read the latest committed geometry
    // without re-subscribing listeners on every frame (and without side
    // effects inside state updaters).
    const panelSizeRef = useRef(panelSize);
    panelSizeRef.current = panelSize;

    const dragRef = useRef<{
        pointerId: number;
        startX: number;
        startY: number;
        originX: number;
        originY: number;
        moved: boolean;
        target: 'mascot' | 'panel';
    } | null>(null);
    const resizeRef = useRef<{
        pointerId: number;
        startX: number;
        startY: number;
        startW: number;
        startH: number;
        anchorX: number;
        anchorY: number;
        direction: 'e' | 's' | 'se';
    } | null>(null);
    const settlementTimerRef = useRef<number | null>(null);
    const lastLoginidRef = useRef<string>('');
    const headerRef = useRef<HTMLDivElement | null>(null);

    const clampToViewport = useViewportClamp();

    // ── Global availability (master repair §7) ──
    // Once enabled, Bubble Lab stays available in EVERY app view — Trading
    // Lab, its app-owned Trading View full layer, and all other tabs. The
    // shared tab host unmounts inactive pages (the lab among them), so the
    // bridge now RETAINS the last valid context outside the lab; the overlay
    // renders from it and blocks execution while the engine is unmounted.
    // One logical instance, one authoritative enabled state — the portal in
    // the app Layout never remounts on navigation.
    const hasContext = Boolean(context && context.loginid);
    const shouldRender = enabled;

    // ── OFF (menu switch or the X button's authoritative toggle): stop a
    // Bubble Lab-owned running session through the lab's own safe stop, and
    // reopen COMPACT + IDLE on the next enable (§3/§9). The stopped event is
    // emitted once by the canonical session-transition watcher below — this
    // effect never pushes its own copy. A stop already performed synchronously
    // by the X path is not repeated (idempotent, no duplicate dispatches). ──
    const stoppedForDisableRef = useRef(false);
    useEffect(() => {
        if (enabled) {
            stoppedForDisableRef.current = false;
            return;
        }
        if (context?.session.isRunning && !stoppedForDisableRef.current) {
            stoppedForDisableRef.current = true;
            getBubbleLabActions()?.stop();
        }
        // OFF (menu switch or X): stop all Bubble Lab playback immediately;
        // settlement tracking of already purchased
        // contracts keeps running through the canonical pipeline.
        stopAllBubbleLabAudio();
        setSurface('collapsed');
        setExpression(current => (current === 'win' || current === 'loss' ? current : 'idle'));
        clearInvalidFields();
    }, [enabled, context?.session.isRunning]);

    // ── Account scope (§P02): a retained context from a PREVIOUS account must
    // never surface after an account switch done outside the lab. The live
    // account is observed from the client store; a mismatched retained context
    // is dropped (the next lab mount republishes the new account's context).
    // Canonical journal/ledger records keep their own home — nothing is reset
    // there. With no live account identity (pre-login), nothing is dropped. ──
    const liveLoginid = store?.client?.loginid || '';
    useEffect(() => {
        if (!liveLoginid || !context?.loginid) return;
        if (context.loginid !== liveLoginid) clearRetainedBubbleLabContext();
    }, [liveLoginid, context?.loginid]);

    // ── Account switch while a NEW context publishes (lab remount): clear
    // scoped UI data and collapse the surface (canonical records keep theirs). ──
    useEffect(() => {
        if (!context?.loginid) return;
        if (lastLoginidRef.current && lastLoginidRef.current !== context.loginid) {
            resetScopedData();
            setSurface('collapsed');
        }
        lastLoginidRef.current = context.loginid;
    }, [context?.loginid]);

    const resetScopedData = () => {
        clearBubbleLabEvents();
        updateBubbleLabPrefs({ lastReadEventTime: Date.now() });
    };

    // Mirror of prefs for effects that must NOT re-run on every preference
    // change (e.g. active drags persist positions, which would otherwise
    // reset live positions mid-gesture).
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;

    // ── Default positions + preferred size on first show ──
    // Correction 4: the panel opens COMPACT — the user's preferred (stored)
    // size when it fits, otherwise the largest usable floating size for the
    // CURRENT viewport. Never maximized automatically, on any device.
    const panelSizeInitRef = useRef(false);
    useEffect(() => {
        if (!shouldRender) return;
        const storedPrefs = prefsRef.current;
        const effectiveMin = getEffectiveMinSize();
        if (!panelSizeInitRef.current) {
            panelSizeInitRef.current = true;
            setPanelSize({
                width: clamp(
                    storedPrefs.panelWidth || PANEL_WIDTH_DEFAULT,
                    effectiveMin.width,
                    Math.max(effectiveMin.width, window.innerWidth - PANEL_MARGIN * 2)
                ),
                height: clamp(
                    storedPrefs.panelHeight || PANEL_HEIGHT_DEFAULT,
                    effectiveMin.height,
                    Math.max(effectiveMin.height, window.innerHeight - PANEL_MARGIN * 2)
                ),
            });
        }
        setMascotPos(previous => {
            if (previous) return previous;
            const size = MASCOT_SIZE_DEFAULT;
            const stored =
                storedPrefs.mascotX !== null && storedPrefs.mascotY !== null
                    ? clampToViewport(storedPrefs.mascotX, storedPrefs.mascotY, size, size)
                    : null;
            return stored || { x: window.innerWidth - size - 28, y: Math.round(window.innerHeight * 0.6) };
        });
        setPanelPos(previous => {
            if (previous) return previous;
            const width = clamp(
                storedPrefs.panelWidth || PANEL_WIDTH_DEFAULT,
                effectiveMin.width,
                Math.max(effectiveMin.width, window.innerWidth - PANEL_MARGIN * 2)
            );
            const height = clamp(
                storedPrefs.panelHeight || PANEL_HEIGHT_DEFAULT,
                effectiveMin.height,
                Math.max(effectiveMin.height, window.innerHeight - PANEL_MARGIN * 2)
            );
            const stored =
                storedPrefs.panelX !== null && storedPrefs.panelY !== null
                    ? clampToViewport(storedPrefs.panelX, storedPrefs.panelY, width, height)
                    : null;
            return (
                stored ||
                clampToViewport(window.innerWidth - width - 40, Math.round(window.innerHeight * 0.2), width, height)
            );
        });
    }, [shouldRender, clampToViewport]);

    // ── Clamp on resize / orientation change ──
    // Viewport changes only ever apply the MINIMUM correction needed to keep
    // the panel inside the window (size floor + position clamp) — they never
    // switch window modes and never override deliberate user geometry.
    useEffect(() => {
        if (!shouldRender) return undefined;
        const onResize = () => {
            const effectiveMin = getEffectiveMinSize();
            setMascotPos(previous =>
                previous ? clampToViewport(previous.x, previous.y, MASCOT_SIZE_DEFAULT, MASCOT_SIZE_DEFAULT) : previous
            );
            setPanelPos(previous => {
                if (!previous) return previous;
                const width = Math.max(
                    effectiveMin.width,
                    Math.min(panelSize.width, window.innerWidth - PANEL_MARGIN * 2)
                );
                const height = Math.max(
                    effectiveMin.height,
                    Math.min(panelSize.height, window.innerHeight - PANEL_MARGIN * 2)
                );
                setPanelSize({ width, height });
                return clampToViewport(previous.x, previous.y, width, height);
            });
        };
        window.addEventListener('resize', onResize);
        window.addEventListener('orientationchange', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            window.removeEventListener('orientationchange', onResize);
        };
    }, [shouldRender, panelSize.width, panelSize.height, clampToViewport]);

    // ── Reduced motion ──
    useEffect(() => {
        if (!window.matchMedia) return undefined;
        const query = window.matchMedia('(prefers-reduced-motion: reduce)');
        const onChange = () => setReducedMotion(query.matches);
        query.addEventListener?.('change', onChange);
        return () => query.removeEventListener?.('change', onChange);
    }, []);

    // ── Expression priority: settlement flash > trading > waiting > idle ──
    // Started/stopped transitions (from EITHER interface — the lab's own
    // Start/Stop buttons or Bubble Lab's) are recorded once per real
    // transition by watching the canonical session snapshot.
    const prevRunningRef = useRef(false);
    useEffect(() => {
        if (!context) return;
        const { isRunning, isWaitingForSettlement } = context.session;
        if (prevRunningRef.current !== isRunning) {
            pushBubbleLabEvent({
                kind: isRunning ? 'started' : 'stopped',
                profit: null,
                message: isRunning ? 'Session started' : 'Session stopped',
                contractLabel: context.contractLabel,
            });
            prevRunningRef.current = isRunning;
        }
        if (isRunning || isWaitingForSettlement) {
            setExpression(isWaitingForSettlement ? 'thinking' : 'trading');
        } else {
            setExpression(current => (current === 'win' || current === 'loss' ? current : 'idle'));
        }
    }, [context]);

    // ── Settlement flash: coalesce rapid settlements, no queued backlog ──
    const lastEventIdRef = useRef<string>('');
    useEffect(() => {
        const latest = events[0];
        if (!latest || latest.id === lastEventIdRef.current) return;
        lastEventIdRef.current = latest.id;
        if (latest.kind !== 'settlement') return;
        const profit = latest.profit ?? 0;
        setExpression(profit > 0 ? 'win' : profit < 0 ? 'loss' : 'idle');
        if (settlementTimerRef.current) window.clearTimeout(settlementTimerRef.current);
        settlementTimerRef.current = window.setTimeout(() => {
            setExpression(() => {
                const live = getBubbleLabContext();
                if (live?.session.isRunning) return 'trading';
                if (live?.session.isWaitingForSettlement) return 'thinking';
                return 'idle';
            });
        }, 1100);
        return () => {
            if (settlementTimerRef.current) {
                window.clearTimeout(settlementTimerRef.current);
                settlementTimerRef.current = null;
            }
        };
    }, [events]);

    // ── Correction 2: a VALID start opens Stats → Transactions. ──
    // The intent is recorded ONLY by the explicit Start action; if validation
    // rejects the run the intent is dropped (existing error feedback stays
    // authoritative, no false running state, no navigation), and a consumed
    // intent can never fire again on purchases, ticks or other surfaces'
    // starts. On acceptance BOTH the Stats tab and its Transactions subview
    // activate (the required Start → Stats → Transactions sequence) — and the
    // user remains free to pick any other section afterwards (no forcing).
    const startIntentRef = useRef(0);
    const handleBubbleStartIntent = useCallback(() => {
        startIntentRef.current = Date.now();
    }, []);

    useEffect(() => {
        const intentAt = startIntentRef.current;
        if (!context || !intentAt) return;
        if (context.session.isRunning) {
            startIntentRef.current = 0;
            if (tab !== 'stats') {
                setTab('stats');
                updateBubbleLabPrefs({ lastTab: 'stats' });
            }
            setStatsSubview('transactions');
            return;
        }
        if (context.startBlockReason || Date.now() - intentAt > 8000) {
            startIntentRef.current = 0;
        }
    }, [context, tab]);

    // ── MASTER PRECISION AUDIT §6: Clear Bubble Lab History — a complete
    // reset of Bubble Lab's recorded working history. ──
    // §6.1 RUNNING-STATE PROTECTION: while a bubble session is running or
    // waiting for settlement the control is disabled AND the underlying
    // handler rejects — a running bot's operational history can never be
    // cleared accidentally. Clearing becomes available once stopped.
    // §6.2 FULL RESET: alerts feed, presentation boundary (Stats summary,
    // transactions and journal scope), the independent history scope
    // (owned contracts) and the unread marker reset together — Bubble Lab
    // appears as a fresh session with zero historical results.
    // §6.4 SAFETY: canonical broker transactions, journal records, audit
    // information, the Trading Lab drawer, other bots and open-contract
    // tracking are NEVER touched; the user's configuration is preserved.
    const [clearNoteVisible, setClearNoteVisible] = useState(false);
    const clearNoteTimerRef = useRef<number | null>(null);
    const clearPresentationHistory = useCallback(() => {
        const live = getBubbleLabContext();
        if (live?.session.isRunning || live?.session.isWaitingForSettlement) {
            // Handler-level rejection (§6.1) — the disabled button is not the
            // only guard. No success note, nothing cleared.
            return;
        }
        clearBubbleLabEvents();
        // §6.4: open (unsettled) contracts keep their live tracking — their
        // identities survive the clear so the settlement reconciles into the
        // new scope. Settled history scope is dropped entirely.
        const unsettledOwned: string[] = [];
        ((store?.transactions?.transactions || []) as Array<{ type: string; data?: unknown }>).forEach(entry => {
            if (entry.type !== transaction_elements.CONTRACT || typeof entry.data !== 'object' || !entry.data) return;
            const contract = entry.data as TContractInfo;
            if (contract.is_completed) return;
            const identity = getTransactionIdentity(contract);
            if (identity && isBubbleLabOwnedContract(identity)) unsettledOwned.push(identity);
        });
        clearBubbleLabHistoryScope(unsettledOwned);
        const now = Date.now();
        updateBubbleLabPrefs({ historyResetAt: now, lastReadEventTime: now });
        setClearNoteVisible(true);
        if (clearNoteTimerRef.current) window.clearTimeout(clearNoteTimerRef.current);
        clearNoteTimerRef.current = window.setTimeout(() => setClearNoteVisible(false), 4000);
    }, [store?.transactions?.transactions]);
    useEffect(
        () => () => {
            if (clearNoteTimerRef.current) window.clearTimeout(clearNoteTimerRef.current);
        },
        []
    );
    const historyBoundary = prefs.historyResetAt || 0;
    const clearLocked = Boolean(context?.session.isRunning || context?.session.isWaitingForSettlement);

    // ── Unread badge: events arriving while collapsed or on other tabs ──
    const unread = useMemo(() => {
        const threshold = prefs.lastReadEventTime;
        return events.filter(event => event.time > threshold).length;
    }, [events, prefs.lastReadEventTime]);

    const markEventsRead = useCallback(() => {
        const latestTime = events[0]?.time ?? Date.now();
        if (latestTime > prefs.lastReadEventTime) {
            updateBubbleLabPrefs({ lastReadEventTime: latestTime });
        }
    }, [events, prefs.lastReadEventTime]);

    useEffect(() => {
        if (surface === 'expanded' && tab === 'alerts') markEventsRead();
    }, [surface, tab, markEventsRead]);

    // ── Journal messages (canonical stream, read-only) ──
    // §6.3: the feed is scoped to Bubble Lab's presentation boundary — after
    // "Clear Bubble Lab history", stale journal messages from the previous
    // session can never reappear in Alerts.
    const journalMessages = useMemo(() => {
        const raw = (journal?.unfiltered_messages || []) as Array<{
            unique_id?: string;
            message?: unknown;
            message_type?: string;
            time?: string;
            date?: unknown;
        }>;
        return raw
            .filter(
                item =>
                    !historyBoundary ||
                    !getJournalBoundaryEpoch(item) ||
                    getJournalBoundaryEpoch(item) >= historyBoundary
            )
            .slice(0, 60)
            .map(item => ({
                id: String(item.unique_id || `${item.time}-${Math.random()}`),
                message:
                    typeof item.message === 'string'
                        ? item.message
                        : item.message instanceof Error
                          ? item.message.message
                          : String(item.message ?? ''),
                messageType: String(item.message_type || 'success'),
                time: String(item.time || ''),
            }));
    }, [journal?.unfiltered_messages, historyBoundary]);

    // ── MOBILE RESIZING ADDENDUM — continuous adaptive layout tiers. ──
    // Derived from the panel's OWN live box on BOTH axes (any viewport),
    // recalculated on every resize frame, they drive the CSS classes that
    // progressively compact the header, navigation and body as space
    // diminishes — the content never dictates a resizing restriction. Pure
    // presentation: resizing and navigating never touch trades, configuration,
    // statistics, alerts or the user's geometry (zero regression). A
    // maximized panel's box is the usable viewport (its inline geometry is
    // viewport-driven), so the tiers follow the viewport in that mode.
    const layoutBox = prefs.maximized
        ? {
              width: Math.max(PANEL_WIDTH_FLOOR, window.innerWidth - PANEL_MARGIN * 2),
              height: Math.max(PANEL_HEIGHT_FLOOR, window.innerHeight - PANEL_MARGIN * 2),
          }
        : panelSize;
    const widthTier: TPanelWidthTier =
        layoutBox.width < 220 ? 'micro' : layoutBox.width < 330 ? 'tiny' : layoutBox.width < 500 ? 'narrow' : 'normal';
    const heightTier: TPanelHeightTier =
        layoutBox.height < 220 ? 'mini' : layoutBox.height < 340 ? 'short' : 'comfortable';

    // ── Drag logic (pointer capture + movement threshold distinguishes tap from drag) ──
    const beginDrag = (target: 'mascot' | 'panel') => (event: React.PointerEvent) => {
        // Any new pointer gesture invalidates a stale tap-suppression window —
        // suppression only ever applies to the trailing click of ITS OWN drag.
        suppressTapClickRef.value = false;
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        if (prefs.pinned) return; // pin = position lock (never blocks Stop/Close)
        // A maximized panel is a window-mode transition, not a drag target (§5).
        if (target === 'panel' && prefs.maximized) return;
        // Drag and resize are exclusive operations (§6): never overlap.
        if (resizeRef.current) return;
        const origin = target === 'mascot' ? mascotPos : panelPos;
        if (!origin) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: origin.x,
            originY: origin.y,
            moved: false,
            target,
        };
    };

    useEffect(() => {
        if (!shouldRender) return undefined;
        const onPointerMove = (event: PointerEvent) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (!drag.moved && Math.hypot(dx, dy) < 4) return;
            drag.moved = true;
            setIsDragging(true);
            if (drag.target === 'mascot') {
                setMascotPos(
                    clampToViewport(drag.originX + dx, drag.originY + dy, MASCOT_SIZE_DEFAULT, MASCOT_SIZE_DEFAULT)
                );
            } else {
                setPanelPos(clampToViewport(drag.originX + dx, drag.originY + dy, panelSize.width, panelSize.height));
            }
        };
        const endDrag = (event: PointerEvent) => {
            const drag = dragRef.current;
            if (!drag || drag.pointerId !== event.pointerId) return;
            dragRef.current = null;
            setIsDragging(false);
            if (drag.moved) {
                // Suppress the trailing click on THIS surface only (tap ≠ drag).
                suppressTapClickRef.value = true;
                suppressTapClickRef.target = drag.target;
                window.setTimeout(() => {
                    suppressTapClickRef.value = false;
                }, 120);
                if (drag.target === 'mascot' && mascotPos) {
                    updateBubbleLabPrefs({ mascotX: mascotPos.x, mascotY: mascotPos.y });
                } else if (drag.target === 'panel' && panelPos) {
                    updateBubbleLabPrefs({ panelX: panelPos.x, panelY: panelPos.y });
                }
            }
        };
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', endDrag);
        window.addEventListener('pointercancel', endDrag);
        return () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', endDrag);
            window.removeEventListener('pointercancel', endDrag);
        };
    }, [shouldRender, mascotPos, panelPos, panelSize.width, panelSize.height, clampToViewport]);

    // ── Resize handles (touch + mouse, edges + corner) — independent of drag ──
    // Resizing updates DIMENSIONS ONLY, anchored at the panel's top-left
    // origin: the anchor never moves during a resize, which keeps the pinned
    // placement stable (G04) and makes growth stop at the viewport edge
    // instead of pushing the window. Pinning never disables resizing (§6.3);
    // a maximized panel is restored first (window mode ≠ resize). Touch and
    // mouse share the same pointer handlers; the handles are available at
    // every viewport width (correction 4 — no mobile exception).
    //
    // MOBILE RESIZING ADDENDUM: there is no configured minimum anymore — the
    // gesture runs continuously down to the FUNCTIONAL floor (see
    // PANEL_*_FLOOR), which exists only so the handle stays grabbable. While
    // a gesture is active a body-level flag suppresses text selection and
    // stray page interaction; it is removed on pointer up/cancel and on
    // unmount, so scrolling/selection elsewhere is never affected.
    const beginResize = (direction: 'e' | 's' | 'se') => (event: React.PointerEvent) => {
        if (event.button !== 0 && event.pointerType === 'mouse') return;
        if (prefs.maximized) return;
        if (dragRef.current || resizeRef.current) return;
        if (!panelPos) return;
        event.preventDefault();
        event.stopPropagation();
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
        document.body.classList.add('bl-resizing');
        resizeRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            startW: panelSize.width,
            startH: panelSize.height,
            anchorX: panelPos.x,
            anchorY: panelPos.y,
            direction,
        };
    };

    useEffect(() => {
        if (!shouldRender) return undefined;
        const onPointerMove = (event: PointerEvent) => {
            const resize = resizeRef.current;
            if (!resize || resize.pointerId !== event.pointerId) return;
            // The ONLY bounds are the functional floor (handle stays
            // grabbable) and the viewport itself — no configured minimum
            // interrupts the gesture (MOBILE RESIZING ADDENDUM).
            const effectiveMin = getEffectiveMinSize();
            const maxWidth = Math.max(effectiveMin.width, window.innerWidth - resize.anchorX - PANEL_MARGIN);
            const maxHeight = Math.max(effectiveMin.height, window.innerHeight - resize.anchorY - PANEL_MARGIN);
            const width =
                resize.direction === 's'
                    ? resize.startW
                    : clamp(resize.startW + (event.clientX - resize.startX), effectiveMin.width, maxWidth);
            const height =
                resize.direction === 'e'
                    ? resize.startH
                    : clamp(resize.startH + (event.clientY - resize.startY), effectiveMin.height, maxHeight);
            setPanelSize({ width, height });
            // The anchor stays fixed by construction — no position change here.
        };
        const endResize = (event: PointerEvent) => {
            if (!resizeRef.current || resizeRef.current.pointerId !== event.pointerId) return;
            resizeRef.current = null;
            document.body.classList.remove('bl-resizing');
            // Persist the preferred normal size (§9); position never changed.
            const size = panelSizeRef.current;
            updateBubbleLabPrefs({ panelWidth: size.width, panelHeight: size.height });
        };
        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', endResize);
        window.addEventListener('pointercancel', endResize);
        return () => {
            window.removeEventListener('pointermove', onPointerMove);
            window.removeEventListener('pointerup', endResize);
            window.removeEventListener('pointercancel', endResize);
            // An unmount mid-gesture must never leak the suppression flag.
            document.body.classList.remove('bl-resizing');
        };
    }, [shouldRender]);

    // ── Surface transitions ──
    // Expand always returns to the prior valid NORMAL panel (§5): the saved
    // normal geometry, pin state, configuration and live session survive the
    // collapsed period untouched — maximize is a separate window mode.
    const expand = () => {
        setSurface('expanded');
        if (prefsRef.current.maximized) updateBubbleLabPrefs({ maximized: false });
        setPanelPos(previous =>
            previous ? clampToViewport(previous.x, previous.y, panelSize.width, panelSize.height) : previous
        );
    };
    // Minimize (from normal OR maximized) collapses to the circular robot;
    // the run, configuration and statistics continue uninterrupted.
    const minimize = () => {
        if (prefsRef.current.maximized) updateBubbleLabPrefs({ maximized: false });
        setSurface('collapsed');
    };

    // ── Full disable (the X button): the SAME authoritative deactivation as
    // the menu switch (§4). Synchronous order matters: revoke purchase
    // authorization first (the lab's own stop invalidates the run generation,
    // aborts pending entry work and clears timers), then flip the shared
    // enabled state (persists + notifies the menu), then drop transient UI.
    // The stopped event is emitted once by the canonical watcher. ──
    const fullDisable = () => {
        const live = getBubbleLabContext();
        if (live?.session.isRunning) {
            stoppedForDisableRef.current = true;
            getBubbleLabActions()?.stop();
        }
        // Synchronous audio shutdown — no settlement cue can outlive Close.
        stopAllBubbleLabAudio();
        dispatchBubbleLabToggle(false);
        clearInvalidFields();
        if (prefsRef.current.maximized) updateBubbleLabPrefs({ maximized: false });
        setSurface('collapsed');
    };

    const toggleSurface = () => {
        if (surface === 'collapsed') expand();
        else minimize();
    };

    // ── Keyboard positioning alternative for the collapsed mascot ──
    const mascotKeyboardMove = (dx: number, dy: number) => {
        setMascotPos(previous => {
            if (!previous) return previous;
            const next = clampToViewport(previous.x + dx, previous.y + dy, MASCOT_SIZE_DEFAULT, MASCOT_SIZE_DEFAULT);
            updateBubbleLabPrefs({ mascotX: next.x, mascotY: next.y });
            return next;
        });
    };

    const panelKeyboardMove = (dx: number, dy: number) => {
        if (prefs.maximized) return; // maximized is not movable (§5)
        setPanelPos(previous => {
            if (!previous) return previous;
            const next = clampToViewport(previous.x + dx, previous.y + dy, panelSize.width, panelSize.height);
            updateBubbleLabPrefs({ panelX: next.x, panelY: next.y });
            return next;
        });
    };

    if (!shouldRender || !mascotPos) return null;

    const statusKey = context?.session.isRunning
        ? 'running'
        : context?.session.isWaitingForSettlement
          ? 'waiting'
          : 'ready';

    // Expanded geometry: maximized fits the usable viewport (normal geometry
    // is preserved separately; the safe-area refinements for maximized are
    // applied in CSS); normal uses the saved anchor + size, floored at the
    // viewport-aware minimum so the panel always stays fully usable.
    const effectiveMin = getEffectiveMinSize();
    const expandedStyle = prefs.maximized
        ? {
              left: PANEL_MARGIN,
              top: PANEL_MARGIN,
              width: Math.max(effectiveMin.width, window.innerWidth - PANEL_MARGIN * 2),
              height: Math.max(effectiveMin.height, window.innerHeight - PANEL_MARGIN * 2),
          }
        : {
              left: panelPos?.x || 0,
              top: panelPos?.y || 0,
              width: panelSize.width,
              height: panelSize.height,
          };

    return createPortal(
        <div className='bl-root' data-testid='dt_bubble_lab_overlay'>
            {surface === 'collapsed' ? (
                <div
                    className='bl-collapsed'
                    style={{ left: mascotPos.x, top: mascotPos.y }}
                    onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            toggleSurface();
                        } else if (event.key === 'ArrowLeft') mascotKeyboardMove(-8, 0);
                        else if (event.key === 'ArrowRight') mascotKeyboardMove(8, 0);
                        else if (event.key === 'ArrowUp') mascotKeyboardMove(0, -8);
                        else if (event.key === 'ArrowDown') mascotKeyboardMove(0, 8);
                    }}
                >
                    <BubbleMascot
                        expression={expression}
                        unread={unread}
                        onToggle={toggleSurface}
                        onDragStart={beginDrag('mascot')}
                        isDragging={isDragging}
                        reducedMotion={reducedMotion}
                    />
                </div>
            ) : (
                <div className={`bl-expanded ${prefs.maximized ? 'bl-expanded--max' : ''}`} style={expandedStyle}>
                    {!prefs.maximized && (
                        <>
                            <div
                                className='bl-resize-handle bl-resize-handle--right'
                                onPointerDown={beginResize('e')}
                                aria-hidden='true'
                            />
                            <div
                                className='bl-resize-handle bl-resize-handle--bottom'
                                onPointerDown={beginResize('s')}
                                aria-hidden='true'
                            />
                            <div
                                className='bl-resize-handle bl-resize-handle--corner'
                                onPointerDown={beginResize('se')}
                                aria-hidden='true'
                            />
                        </>
                    )}
                    <BubblePanel
                        context={hasContext ? context : null}
                        expression={expression}
                        pinned={prefs.pinned}
                        statusKey={statusKey}
                        tab={tab}
                        onTabChange={nextTab => {
                            setTab(nextTab);
                            updateBubbleLabPrefs({ lastTab: nextTab });
                        }}
                        onStartIntent={handleBubbleStartIntent}
                        statsSubview={statsSubview}
                        onStatsSubviewChange={setStatsSubview}
                        historyBoundary={historyBoundary}
                        prefs={prefs}
                        unread={unread}
                        filter={filter}
                        journalMessages={journalMessages}
                        events={events}
                        maximized={prefs.maximized}
                        headerRef={headerRef}
                        onHeaderPointerDown={beginDrag('panel')}
                        onPinToggle={() => updateBubbleLabPrefs({ pinned: !prefs.pinned })}
                        onMaximizeToggle={() => updateBubbleLabPrefs({ maximized: !prefs.maximized })}
                        onMinimize={minimize}
                        onClose={fullDisable}
                        onFilterChange={setFilter}
                        onClearEvents={clearPresentationHistory}
                        clearNote={clearNoteVisible}
                        clearLocked={clearLocked}
                        adaptationNotice={adaptationNotice}
                        widthTier={widthTier}
                        heightTier={heightTier}
                        isDragging={isDragging}
                        reducedMotion={reducedMotion}
                        keyboardMove={panelKeyboardMove}
                    />
                </div>
            )}
        </div>,
        document.body
    );
});

export default BubbleLabOverlay;

// ═══════════════════════════════════════════════════════════════════
// New Contract Family Cards — Live Barrier Updates + family parameters
// ═══════════════════════════════════════════════════════════════════
// Dedicated cards for the eight new Trading Lab contract families.
// Every contract-specific parameter lives here; the shared Trade
// Settings card (TradingPanel) is NOT modified by this module beyond
// accepting two optional render slots.
//
// The Live Barrier Updates card:
//   • shows Positive Barrier / Negative Barrier per the selected
//     contract's ACTUAL barrier semantics (single-barrier contracts
//     show only the applicable side; ATM contracts show the automatic
//     reset barrier; contracts without barriers show no barrier card);
//   • computes live absolute values from the shared tick stream and
//     re-computes on every market/contract/duration change;
//   • validates the exact proposal parameters through the Deriv
//     proposal workflow (subscribed proposal stream) and surfaces
//     Current / Updating / Unavailable / Invalid states;
//   • lets the user switch each barrier individually to a CUSTOM
//     value — auto-computed values stay read-only.
// ═══════════════════════════════════════════════════════════════════

import React, { useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import ToggleSwitch from '@/components/shared_ui/toggle-switch/toggle-switch';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import CollapsibleCard from './collapsible-card';
import {
    BarrierCardRowSpec,
    BarrierCardStatus,
    buildNewContractProposalRequest,
    CANCELLATION_OPTIONS,
    CancellationOption,
    computeBarrierAbsolute,
    FALLBACK_GROWTH_RATES,
    formatBarrierAbsolute,
    formatGrowthRateLabel,
    getBarrierCardRows,
    getNewContractSideSpec,
    isValidBarrierOffset,
    MULTIPLIER_CHOICES,
    NEW_CONTRACT_FAMILY_LABELS,
    NewContractFamily,
    NewContractSide,
    NewContractTradeExtras,
} from './deriv-contract-catalog';
import { ContractTypeConfig, DigitContractType, getMarketContractTypes } from './digit-trading-engine';
// Hint cleanliness — the "?" hint icon shared by the whole Trading Lab.
import { DropdownField, QuestionHint } from './form-fields';
import UnderDevelopmentBadge from './under-development-badge';

// ───────────── Shared prop types ─────────────

export interface NewContractCardContext {
    contractType: NewContractFamily;
    config: ContractTypeConfig;
    updateConfig: (ct: DigitContractType, patch: Partial<ContractTypeConfig>) => void;
    /** Latest spot quote for the selected market (shared tick stream). */
    spot: number | null;
    decimalPlaces: number;
    symbol: string;
    symbolDisplayName: string;
    /** Account currency — used for the validation preview pricing. */
    currency: string;
    /** Deriv contract_type identifiers available for the selected market. */
    availableDerivTypes: Set<string> | null;
    selectedSide: NewContractSide;
}

// ───────────── Barrier validation stream ─────────────
// One subscribed proposal per active barrier card, keyed to the exact
// request. Provides: live barrier_choices (vanilla/turbo), continuous
// validation of the barrier set, and the ask/payout preview. The
// subscription is forgotten and rebuilt whenever a relevant parameter
// changes — a response from an older parameter set can never mark the
// current one valid.

/** Shape of a `proposal` stream payload used by the validation stream. */
type ProposalStreamPayload = {
    error?: { message?: string; code?: string };
    proposal?: {
        ask_price?: number | string;
        payout?: number | string;
        barrier_choices?: unknown;
        contract_details?: {
            barrier?: unknown;
            high_barrier?: unknown;
            low_barrier?: unknown;
        };
    };
    subscription?: { id?: string };
    msg_type?: string;
};

interface BarrierValidationState {
    status: BarrierCardStatus;
    message: string;
    askPrice: number | null;
    payout: number | null;
    barrierChoices: string[] | null;
    /** Absolute barriers echoed by the API (contract_details). */
    apiBarrier: string | null;
    apiHighBarrier: string | null;
    apiLowBarrier: string | null;
}

const IDLE_VALIDATION: BarrierValidationState = {
    status: 'unavailable',
    message: 'Waiting for live data…',
    askPrice: null,
    payout: null,
    barrierChoices: null,
    apiBarrier: null,
    apiHighBarrier: null,
    apiLowBarrier: null,
};

const useBarrierValidation = (
    enabled: boolean,
    buildRequest: () => Record<string, unknown> | null,
    requestKey: string,
): BarrierValidationState => {
    const [state, setState] = useState<BarrierValidationState>(IDLE_VALIDATION);
    const buildRequestRef = useRef(buildRequest);
    buildRequestRef.current = buildRequest;

    useEffect(() => {
        if (!enabled || !api_base?.api) {
            setState(IDLE_VALIDATION);
            return undefined;
        }
        let cancelled = false;
        let subscriptionId: string | null = null;
        let messageSubscription: { unsubscribe?: () => void } | null = null;
        // Debounce rapid parameter edits into one validation stream.
        const timer = setTimeout(() => {
            const request = buildRequestRef.current();
            if (!request || cancelled) return;
            setState((prev: BarrierValidationState) => ({
                ...prev,
                status: prev.status === 'invalid' ? 'invalid' : 'updating',
                message: prev.status === 'invalid' ? prev.message : 'Updating…',
            }));
            api_base.api
                .send({ ...request, subscribe: 1 })
                .then((response: ProposalStreamPayload) => {
                    if (cancelled) return;
                    subscriptionId = response?.subscription?.id ?? null;
                    applyResponse(response);
                })
                .catch(() => {
                    if (!cancelled) {
                        setState((prev: BarrierValidationState) => ({ ...prev, status: 'unavailable', message: 'Connection unavailable' }));
                    }
                });
        }, 400);

        const applyResponse = (response: ProposalStreamPayload) => {
            if (cancelled) return;
            if (response?.error) {
                setState((prev: BarrierValidationState) => ({
                    ...prev,
                    status: 'invalid',
                    message: String(response.error?.message || response.error?.code || 'Proposal rejected'),
                }));
                return;
            }
            const proposal = response?.proposal;
            if (!proposal) return;
            const details = proposal.contract_details || {};
            setState({
                status: 'current',
                message: `Validated by proposal · ask ${proposal.ask_price} · payout ${proposal.payout}`,
                askPrice: parseFloat(String(proposal.ask_price)) || null,
                payout: parseFloat(String(proposal.payout)) || null,
                barrierChoices: Array.isArray(proposal.barrier_choices) ? proposal.barrier_choices.map(String) : null,
                apiBarrier: details.barrier != null ? String(details.barrier) : null,
                apiHighBarrier: details.high_barrier != null ? String(details.high_barrier) : null,
                apiLowBarrier: details.low_barrier != null ? String(details.low_barrier) : null,
            });
        };

        messageSubscription = api_base.api.onMessage?.()?.subscribe(({ data }: { data: ProposalStreamPayload }) => {
            if (cancelled || data?.msg_type !== 'proposal' || !data?.proposal) return;
            if (subscriptionId && data?.subscription?.id !== subscriptionId) return;
            applyResponse(data);
        }) ?? null;

        return () => {
            cancelled = true;
            clearTimeout(timer);
            messageSubscription?.unsubscribe?.();
            if (subscriptionId && api_base?.api) {
                try { api_base.api.send({ forget: subscriptionId }); } catch { /* best-effort cleanup */ }
            }
        };
    }, [enabled, requestKey]);

    return state;
};

// ───────────── Status chip ─────────────

const STATUS_META: Record<BarrierCardStatus, { label: string; className: string }> = {
    current: { label: 'Current', className: 'dtl__barrier-status--current' },
    updating: { label: 'Updating', className: 'dtl__barrier-status--updating' },
    unavailable: { label: 'Unavailable', className: 'dtl__barrier-status--unavailable' },
    invalid: { label: 'Invalid', className: 'dtl__barrier-status--invalid' },
};

const BarrierStatusChip: React.FC<{ status: BarrierCardStatus }> = ({ status }) => {
    const meta = STATUS_META[status];
    return (
        <span className={classNames('dtl__barrier-status', meta.className)}>
            <span className='dtl__barrier-status-dot' />
            {meta.label}
        </span>
    );
};

// ───────────── Family barrier config binding ─────────────

interface BarrierRowBinding {
    row: BarrierCardRowSpec;
    offset: string;
    isCustom: boolean;
    /** Resolved title (single-barrier rows reveal their side by sign). */
    title: string;
    setOffset: (value: string) => void;
    setCustom: (value: boolean) => void;
}

const barrierValue = (config: ContractTypeConfig, key: string): string => {
    switch (key) {
        case 'upper': return config.barrierUpper;
        case 'lower': return config.barrierLower;
        case 'single': return config.barrierTouch;
        case 'strike': return config.vanillaStrike;
        case 'turbo': return config.turboBarrier;
        default: return '';
    }
};

const barrierCustom = (config: ContractTypeConfig, key: string): boolean => {
    switch (key) {
        case 'upper': return config.barrierUpperCustom;
        case 'lower': return config.barrierLowerCustom;
        case 'single': return config.barrierTouchCustom;
        case 'strike': return config.vanillaStrikeCustom;
        case 'turbo': return config.turboBarrierCustom;
        default: return false;
    }
};

const getBarrierRowBindings = (
    ctx: NewContractCardContext,
): BarrierRowBinding[] => {
    const { contractType, config, updateConfig } = ctx;
    const rows = getBarrierCardRows(ctx.selectedSide);
    return rows.map(row => ({
        row,
        offset: barrierValue(config, row.key),
        isCustom: barrierCustom(config, row.key),
        title: row.spec.representation === 'atm'
            ? row.title
            : row.key === 'single'
                ? (parseFloat(barrierValue(config, 'single')) >= 0 ? 'Positive Barrier (above spot)' : 'Negative Barrier (below spot)')
                : row.title,
        setOffset: value => updateConfig(contractType, barrierFieldPatch(row.key, value)),
        setCustom: value => updateConfig(contractType, barrierCustomPatch(row.key, value)),
    }));
};

const barrierFieldPatch = (key: string, value: string): Partial<ContractTypeConfig> => {
    switch (key) {
        case 'upper': return { barrierUpper: value };
        case 'lower': return { barrierLower: value };
        case 'single': return { barrierTouch: value };
        case 'strike': return { vanillaStrike: value };
        case 'turbo': return { turboBarrier: value };
        default: return {};
    }
};

const barrierCustomPatch = (key: string, value: boolean): Partial<ContractTypeConfig> => {
    switch (key) {
        case 'upper': return { barrierUpperCustom: value };
        case 'lower': return { barrierLowerCustom: value };
        case 'single': return { barrierTouchCustom: value };
        case 'strike': return { vanillaStrikeCustom: value };
        case 'turbo': return { turboBarrierCustom: value };
        default: return {};
    }
};

// ───────────── Live Barrier Updates card ─────────────

export const LiveBarrierUpdatesCard: React.FC<NewContractCardContext> = ctx => {
    const { contractType, config, symbol, symbolDisplayName, spot, decimalPlaces, currency, availableDerivTypes, selectedSide } = ctx;
    const sideSpec = getNewContractSideSpec(selectedSide);
    const bindings = getBarrierRowBindings(ctx);

    // Exact-request validation stream (proposal workflow). The request
    // key covers every parameter that changes the proposal; the builder
    // closure always produces the CURRENT request.
    const extras: NewContractTradeExtras = useMemo(() => {
        const offsets: NewContractTradeExtras['barrierOffsets'] = {};
        bindings.forEach(binding => {
            if (binding.row.spec.param) offsets[binding.row.spec.param] = binding.offset;
        });
        return { barrierOffsets: offsets };
    }, [bindings]);

    const request = useMemo(() => {
        if (!symbol) return null;
        return buildNewContractProposalRequest({
            symbol,
            currency: currency || 'USD',
            stake: 10,
            side: selectedSide,
            duration: config.purchaseDuration,
            durationUnit: config.durationUnit as 't' | 's' | 'm' | 'h' | 'd',
            extras,
        });
    }, [symbol, currency, selectedSide, config.purchaseDuration, config.durationUnit, extras]);

    const validation = useBarrierValidation(
        Boolean(symbol) && bindings.length > 0,
        () => request,
        JSON.stringify(request),
    );

    const hasBarrierCard = bindings.length > 0;
    const spotStale = spot === null;

    return (
        <CollapsibleCard
            title='Live Barrier Updates'
            subtitle={
                <>
                    <span>{NEW_CONTRACT_FAMILY_LABELS[contractType]}</span> <UnderDevelopmentBadge /> — live barrier values for the current selection
                </>
            }
            defaultOpen={false}
        >
            <div className='dtl__barrier-card'>
                <div className='dtl__barrier-meta'>
                    <div className='dtl__barrier-meta-row'>
                        <Text size='xxs' color='less-prominent'>Selected Market</Text>
                        <Text size='xxs' weight='bold'>{symbol ? `${symbolDisplayName || symbol} (${symbol})` : '—'}</Text>
                    </div>
                    <div className='dtl__barrier-meta-row'>
                        <Text size='xxs' color='less-prominent'>Selected Contract</Text>
                        <Text size='xxs' weight='bold'>{sideSpec.label} · {sideSpec.derivType}</Text>
                    </div>
                    <div className='dtl__barrier-meta-row'>
                        <Text size='xxs' color='less-prominent'>Live Update Status</Text>
                        <BarrierStatusChip status={spotStale ? 'unavailable' : validation.status} />
                    </div>
                </div>

                {!hasBarrierCard && (
                    <span className='dtl__ha-hintwrap'>
                        <QuestionHint
                            label='Barrier'
                            text='This contract is priced without price barriers — no barrier applies.'
                        />
                    </span>
                )}

                {hasBarrierCard && bindings.map(binding => {
                    const { row, offset, isCustom, title } = binding;
                    const isAtm = row.spec.representation === 'atm';
                    const offsetValid = isAtm || isValidBarrierOffset(offset, row.spec.signConstraint);
                    const absolute = isAtm ? spot : computeBarrierAbsolute(offset, spot ?? NaN);
                    const liveChoice = row.spec.representation === 'choices' && validation.barrierChoices?.length
                        ? validation.barrierChoices
                        : null;
                    return (
                        <div key={row.key} className='dtl__barrier-row'>
                            <div className='dtl__barrier-row-heading'>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' weight='bold' color='prominent'>{title}</Text>
                                    <QuestionHint
                                        label={title}
                                        text={
                                            isAtm
                                                ? 'Reset contracts use an automatic at-the-money barrier (the entry spot). The API rejects user barriers for this contract type — the value is read-only.'
                                                : isCustom
                                                  ? `Signed offset from spot (${row.spec.signConstraint === 'negative' ? 'below' : row.spec.signConstraint === 'positive' ? 'above' : 'above or below'}) — enter a signed value such as +1.00 or -0.50 and the absolute barrier updates as you type.`
                                                  : liveChoice
                                                    ? 'API barrier choices — these buttons are the exact barrier values the API accepts for this contract; pick one and the absolute barrier updates with the live spot.'
                                                    : 'Auto mode — the offset stays fixed and the absolute barrier updates with every tick. Switch to Custom to edit this barrier individually.'
                                        }
                                    />
                                </span>
                                {!isAtm && (
                                    <div className='dtl__barrier-mode'>
                                        <Text size='xxs' color='less-prominent'>{isCustom ? 'Custom' : 'Auto'}</Text>
                                        <ToggleSwitch
                                            id={`dtl-barrier-custom-${contractType}-${row.key}`}
                                            name={`${title} custom`}
                                            is_enabled={isCustom}
                                            handleToggle={() => binding.setCustom(!isCustom)}
                                        />
                                    </div>
                                )}
                            </div>
                            {isAtm ? (
                                <>
                                    <div className='dtl__barrier-live-value'>
                                        {formatBarrierAbsolute(absolute, decimalPlaces)}
                                        <span className='dtl__barrier-live-suffix'>live spot — set by the contract at entry</span>
                                    </div>
                                </>
                            ) : isCustom ? (
                                <div className='dtl__barrier-custom-controls'>
                                    <input
                                        className={classNames('dtl__barrier-input', { 'dtl__barrier-input--invalid': !offsetValid })}
                                        value={offset}
                                        onChange={event => binding.setOffset(event.target.value)}
                                        placeholder={row.spec.signConstraint === 'negative' ? '-1.00' : '+1.00'}
                                        aria-label={`${title} offset`}
                                        spellCheck={false}
                                    />
                                    <Text size='xxs' color='less-prominent'>
                                        Live value: {offsetValid ? formatBarrierAbsolute(absolute, decimalPlaces) : '—'}
                                    </Text>
                                    {!offsetValid && (
                                        <Text size='xxs' color='less-prominent' className='dtl__barrier-error'>
                                            {row.spec.signConstraint === 'negative'
                                                ? `${sideSpec.label} barriers must be BELOW spot — enter a negative offset.`
                                                : row.spec.signConstraint === 'positive'
                                                    ? `${sideSpec.label} barriers must be ABOVE spot — enter a positive offset.`
                                                    : 'Enter a signed offset such as +1.00 or -0.50.'}
                                        </Text>
                                    )}
                                </div>
                            ) : liveChoice ? (
                                <div className='dtl__barrier-choices'>
                                    {liveChoice.map(choice => (
                                        <button
                                            key={choice}
                                            type='button'
                                            className={classNames('dtl__barrier-choice', { 'dtl__barrier-choice--active': choice === offset })}
                                            onClick={() => binding.setOffset(choice)}
                                        >
                                            {choice}
                                        </button>
                                    ))}
                                    <Text size='xxs' color='less-prominent'>
                                        Live value: {offsetValid ? formatBarrierAbsolute(absolute, decimalPlaces) : '—'}
                                    </Text>
                                </div>
                            ) : (
                                <>
                                    <div className='dtl__barrier-live-value'>
                                        {offsetValid ? formatBarrierAbsolute(absolute, decimalPlaces) : '—'}
                                        <span className='dtl__barrier-live-suffix'>
                                            spot {spot != null ? spot.toFixed(decimalPlaces) : '—'} {offsetValid && `+ ${offset} offset`}
                                        </span>
                                    </div>
                                </>
                            )}
                        </div>
                    );
                })}

                {hasBarrierCard && (
                    <div className='dtl__barrier-validation'>
                        <Text size='xxs' color='less-prominent' className={classNames({ 'dtl__barrier-error': validation.status === 'invalid' })}>
                            {validation.message}
                            {availableDerivTypes && !availableDerivTypes.has(sideSpec.derivType)
                                ? ' · Contract not offered on the selected market'
                                : ''}
                        </Text>
                    </div>
                )}
            </div>
        </CollapsibleCard>
    );
};

// ───────────── Multiplier settings card ─────────────

export const MultiplierSettingsCard: React.FC<
    Omit<NewContractCardContext, 'spot' | 'decimalPlaces' | 'symbol' | 'symbolDisplayName' | 'availableDerivTypes'> & {
        sessionIsRunning: boolean;
        openContractId: string | null;
        openContractPurchaseTime: number | null;
        onClosePosition: () => void;
        onCancelContract: () => void;
        closeBusy: boolean;
    }
> = ({
    contractType, config, updateConfig,
    sessionIsRunning, openContractId, openContractPurchaseTime,
    onClosePosition, onCancelContract, closeBusy,
}) => {
    const cancellationNow = config.multiplierCancellation !== 'none' && openContractPurchaseTime !== null
        ? (config.multiplierCancellation === '5m' ? 300 : config.multiplierCancellation === '10m' ? 600 : 900)
        : 0;
    const cancelDeadline = openContractPurchaseTime ? openContractPurchaseTime + cancellationNow : 0;
    const canCancel = Boolean(openContractId) && cancellationNow > 0 && Date.now() / 1000 < cancelDeadline;

    return (
        <CollapsibleCard title='Multiplier Settings' subtitle='Leverage, automatic close orders and cancellation window' defaultOpen>
            <div className='dtl__config'>
                <div className='dtl__config-field'>
                    <span className='dtl__mm-labelrow'>
                        <label className='dtl__field-label'>Multiplier</label>
                        <QuestionHint
                            label='Multiplier'
                            text='Accepted multiplier values — verified against the Deriv proposal API.'
                        />
                    </span>
                    <div className='dtl__barrier-choices'>
                        {MULTIPLIER_CHOICES.map(choice => (
                            <button
                                key={choice}
                                type='button'
                                className={classNames('dtl__barrier-choice', { 'dtl__barrier-choice--active': config.multiplier === choice })}
                                onClick={() => updateConfig(contractType, { multiplier: choice })}
                            >
                                {choice}x
                            </button>
                        ))}
                    </div>
                </div>
                <div className='dtl__config-field dtl__config-field--toggle'>
                    <div className='dtl__barrier-row-heading'>
                        <span className='dtl__mm-labelrow'>
                            <Text size='xs' weight='bold' color='prominent'>Automatic close orders (limit order)</Text>
                            <QuestionHint
                                label='Automatic close orders (limit order)'
                                text='The contract closes automatically when the deal value reaches either level (API limit_order).'
                            />
                        </span>
                        <ToggleSwitch
                            id={`dtl-mult-limit-order-${contractType}`}
                            name='Automatic close orders'
                            is_enabled={config.multiplierLimitOrderEnabled}
                            handleToggle={() => updateConfig(contractType, { multiplierLimitOrderEnabled: !config.multiplierLimitOrderEnabled })}
                        />
                    </div>
                    {config.multiplierLimitOrderEnabled && (
                        <div className='dtl__config-field'>
                            <label className='dtl__field-label'>Take Profit ($)</label>
                            <input
                                className='dtl__barrier-input'
                                type='number'
                                min={0.1}
                                step={0.1}
                                value={config.multiplierTakeProfit}
                                onChange={event => updateConfig(contractType, { multiplierTakeProfit: Math.max(0.1, Number(event.target.value) || 0) })}
                            />
                            <label className='dtl__field-label'>Stop Loss ($)</label>
                            <input
                                className='dtl__barrier-input'
                                type='number'
                                min={0.1}
                                step={0.1}
                                value={config.multiplierStopLoss}
                                onChange={event => updateConfig(contractType, { multiplierStopLoss: Math.max(0.1, Number(event.target.value) || 0) })}
                            />
                        </div>
                    )}
                </div>
                <div className='dtl__config-field'>
                    <span className='dtl__mm-labelrow'>
                        <label className='dtl__field-label'>Deal Cancellation</label>
                        <QuestionHint
                            label='Deal Cancellation'
                            text='Purchases a cancellation window (adds to the deal price). While the window is open you can cancel the contract for a refund.'
                        />
                    </span>
                    <select
                        className='dtl__barrier-input dtl__barrier-input--select'
                        value={config.multiplierCancellation}
                        onChange={event => updateConfig(contractType, { multiplierCancellation: event.target.value as CancellationOption })}
                    >
                        {CANCELLATION_OPTIONS.map(option => (
                            <option key={option} value={option}>{option === 'none' ? 'No cancellation' : option}</option>
                        ))}
                    </select>
                </div>
                {openContractId && (
                    <div className='dtl__config-field dtl__config-field--actions'>
                        <button
                            type='button'
                            className='dtl__reset-btn'
                            disabled={closeBusy}
                            onClick={onClosePosition}
                        >
                            {closeBusy ? 'Closing…' : 'Close Position (sell)'}
                        </button>
                        {canCancel && (
                            <button
                                type='button'
                                className='dtl__reset-btn'
                                disabled={closeBusy}
                                onClick={onCancelContract}
                            >
                                Cancel Contract (refund window)
                            </button>
                        )}
                    </div>
                )}
                {!sessionIsRunning && !openContractId && (
                    <span className='dtl__ha-hintwrap'>
                        <QuestionHint
                            label='Multiplier close-out'
                            text='Multiplier deals have no fixed expiry — they close via the limit orders above, a stop-out, or the Close Position button while open.'
                        />
                    </span>
                )}
            </div>
        </CollapsibleCard>
    );
};

// ───────────── Availability hook ─────────────

export const useNewContractAvailability = (symbol: string): Set<string> | null => {
    const [available, setAvailable] = useState<Set<string> | null>(null);
    useEffect(() => {
        let cancelled = false;
        setAvailable(null);
        if (!symbol) return undefined;
        getMarketContractTypes(symbol)
            .then(types => {
                if (!cancelled) setAvailable(new Set(types));
            })
            .catch(() => {
                if (!cancelled) setAvailable(new Set());
            });
        return () => {
            cancelled = true;
        };
    }, [symbol]);
    return available;
};

// ───────────── Exported helpers for the lab ─────────────

/** Family-specific extras + validated duration for a purchase. */
export const resolveNewContractPurchasePlan = (
    _contractType: NewContractFamily,
    config: ContractTypeConfig,
    selectedSide: NewContractSide,
): { ok: true; extras: NewContractTradeExtras; duration: number; durationUnit: 't' | 's' | 'm' | 'h' | 'd' } | { ok: false; error: string } => {
    const sideSpec = getNewContractSideSpec(selectedSide);
    const offsets: NewContractTradeExtras['barrierOffsets'] = {};

    for (const row of getBarrierCardRows(selectedSide)) {
        if (!row.spec.param || row.spec.representation === 'atm') continue;
        const value = barrierValue(config, row.key);
        if (!isValidBarrierOffset(value, row.spec.signConstraint)) {
            return {
                ok: false,
                error: `${sideSpec.label}: barrier "${value || '—'}" is not a valid ${row.spec.signConstraint ?? ''} offset. Fix it in the Live Barrier Updates card.`,
            };
        }
        offsets[row.spec.param] = value;
    }

    const extras: NewContractTradeExtras = { barrierOffsets: offsets };
    if (sideSpec.derivType === 'MULTUP' || sideSpec.derivType === 'MULTDOWN') {
        extras.multiplier = config.multiplier;
        if (config.multiplierLimitOrderEnabled) {
            extras.limitOrder = {
                take_profit: Math.max(0.1, config.multiplierTakeProfit),
                stop_loss: Math.max(0.1, config.multiplierStopLoss),
            };
        }
        if (config.multiplierCancellation !== 'none') {
            extras.cancellation = config.multiplierCancellation;
        }
    }
    // Accumulators: the growth rate is REQUIRED by the ACCU proposal —
    // always resolved from the config's per-tick fraction. When the
    // user enabled the automatic take-profit, it rides the same
    // limit_order field the multipliers use (take_profit only — the
    // accumulator has no stop-loss offset).
    if (sideSpec.derivType === 'ACCU') {
        const growthRate = Number(config.accumulatorGrowthRate);
        extras.growthRate = Number.isFinite(growthRate) && growthRate > 0 ? growthRate : 0.01;
        if (config.accumulatorTakeProfitEnabled) {
            extras.limitOrder = { take_profit: Math.max(0.1, config.accumulatorTakeProfit) };
        }
    }

    const durationUnit = config.durationUnit as 't' | 's' | 'm' | 'h' | 'd';
    const range = sideSpec.durationUnits[durationUnit];
    const duration = range
        ? Math.min(range.max, Math.max(range.min, Math.round(config.purchaseDuration)))
        : config.purchaseDuration;

    return { ok: true, extras, duration, durationUnit };
};

// ───────────── Accumulators — settings card (zip-faithful) ─────────────

/** Per-symbol growth-rate cache — one contracts_for request per market,
 * shared across every remount of the lab (the hook itself lives at the
 * lab's top level, so it runs even while another family is selected). */
const accumulatorGrowthRatesCache = new Map<string, number[]>();

const requestAccumulatorGrowthRates = (symbol: string): Promise<number[]> => {
    const cached = accumulatorGrowthRatesCache.get(symbol);
    if (cached) return Promise.resolve(cached);
    return api_base.api
        ?.send({ contracts_for: symbol } as Record<string, unknown>)
        .then((response: unknown) => {
            const available = (response as {
                contracts_for?: { available?: { contract_type?: string; growth_rate_range?: number[] }[] };
            })?.contracts_for?.available ?? [];
            const accu = available.find(contract => contract?.contract_type === 'ACCU');
            const range = Array.isArray(accu?.growth_rate_range)
                ? accu.growth_rate_range
                    .map(rate => Number(rate))
                    .filter(rate => Number.isFinite(rate) && rate > 0 && rate <= 0.05)
                : [];
            const rates = range.length ? range : [...FALLBACK_GROWTH_RATES];
            accumulatorGrowthRatesCache.set(symbol, rates);
            return rates;
        })
        .catch(() => [...FALLBACK_GROWTH_RATES]) ?? Promise.resolve([...FALLBACK_GROWTH_RATES]);
};

/**
 * Live growth-rate options for the selected accumulator market.
 *
 * The authoritative set is the ACCU contract's `growth_rate_range` in
 * the market's `contracts_for` response (e.g. 0.01–0.05 for the
 * continuous indices). Until the response arrives — or when the
 * selected market offers no ACCU contract at all — the verified
 * fallback set (1%–5%) keeps the controls usable; the purchase itself
 * remains guarded by the availability hook, so a market without ACCU
 * can never fire a trade.
 */
export const useAccumulatorGrowthRates = (symbol: string): { value: number; label: string }[] => {
    const [rates, setRates] = useState<number[]>([...FALLBACK_GROWTH_RATES]);
    useEffect(() => {
        let cancelled = false;
        if (!symbol || !api_base?.api) return undefined;
        requestAccumulatorGrowthRates(symbol).then(resolved => {
            if (!cancelled) setRates(resolved);
        });
        return () => {
            cancelled = true;
        };
    }, [symbol]);
    return rates.map(rate => ({ value: rate, label: formatGrowthRateLabel(rate) }));
};

/** One ACCU proposal push, narrowed to the fields the contract info
 * summary reads — the same response shape the standalone Accumulators
 * app maps in its proposal hook. */
type AccumulatorSettingsProposalMessage = {
    proposal?: {
        id?: string;
        contract_details?: {
            maximum_payout?: number | string;
            maximum_ticks?: number | string;
            tick_size_barrier_percentage?: string | number;
        };
        validation_params?: {
            payout?: { max?: string };
            max_ticks?: number | string;
        };
    };
    subscription?: { id?: string };
    msg_type?: string;
};

interface AccumulatorContractSummary {
    hasProposal: boolean;
    maxPayout: number;
    maxTicks: number;
    barrierPercentage: string;
}

const EMPTY_CONTRACT_SUMMARY: AccumulatorContractSummary = {
    hasProposal: false,
    maxPayout: 0,
    maxTicks: 0,
    barrierPercentage: '',
};

/**
 * Accumulator Settings card — the zip-faithful accumulator controls.
 *
 * The standalone Accumulators app's trade controls are allocated
 * exactly like this across the lab:
 *   • Accumulator Settings (this card) — Growth rate (per-tick %, the
 *     market's own growth_rate_range) + the optional Take profit
 *     (empty = no limit) + the contract info summary that proposal
 *     stream reports (Max. payout / Barrier / Max. duration);
 *   • Trade Settings (the first card) — the Stake;
 *   • Accumulators Chart — the live chart with the growing barriers.
 * There is NO money management anywhere in the Accumulator layout.
 * Every explanation sits inside its "?" hint icon, controls lock while
 * a run is active, and the preview proposal stream is fully released
 * (listener + server forget) when the card collapses or unmounts.
 */
export const AccumulatorSettingsCard: React.FC<
    Omit<NewContractCardContext, 'spot' | 'decimalPlaces' | 'symbolDisplayName' | 'availableDerivTypes'> & {
        sessionIsRunning: boolean;
        growthRateOptions: { value: number; label: string }[];
    }
> = ({ contractType, config, updateConfig, symbol, currency, sessionIsRunning, growthRateOptions }) => {
    const selectedGrowth = growthRateOptions.some(option => option.value === config.accumulatorGrowthRate)
        ? config.accumulatorGrowthRate
        : growthRateOptions[0]?.value ?? config.accumulatorGrowthRate;

    // The take-profit input is a free optional field exactly like the
    // standalone app's: EMPTY means "no limit". Local string state
    // keeps typing smooth (an empty intermediate state is valid), and
    // the config mirrors it with the same payload rule the app uses —
    // only a positive value rides the purchase as limit_order.take_profit.
    const [takeProfitInput, setTakeProfitInput] = useState(() =>
        config.accumulatorTakeProfitEnabled && config.accumulatorTakeProfit > 0
            ? String(config.accumulatorTakeProfit)
            : '');
    const lastPushedTakeProfitRef = useRef<string | null>(null);
    useEffect(() => {
        const serialized = config.accumulatorTakeProfitEnabled && config.accumulatorTakeProfit > 0
            ? String(config.accumulatorTakeProfit)
            : '';
        // Our own echo — keep the user's raw typing (e.g. the trailing
        // zero in "0.50") instead of snapping to the serialized number.
        if (lastPushedTakeProfitRef.current === serialized) return;
        setTakeProfitInput(serialized);
    }, [config.accumulatorTakeProfitEnabled, config.accumulatorTakeProfit]);

    const handleTakeProfitChange = (raw: string) => {
        setTakeProfitInput(raw);
        const trimmed = raw.trim();
        const parsed = parseFloat(trimmed);
        if (!trimmed || !Number.isFinite(parsed) || parsed <= 0) {
            lastPushedTakeProfitRef.current = '';
            updateConfig(contractType, { accumulatorTakeProfitEnabled: false });
            return;
        }
        lastPushedTakeProfitRef.current = String(parsed);
        updateConfig(contractType, { accumulatorTakeProfitEnabled: true, accumulatorTakeProfit: parsed });
    };

    // ── ACCU proposal preview stream — the contract info summary ──
    // The same subscribed-proposal semantics as the standalone app:
    // rebuilt whenever a relevant parameter changes, first response
    // mapped immediately, follow-up pushes filtered by subscription id,
    // and fully released on cleanup (message listener unsubscribed +
    // server subscription forgotten). A closed market or an
    // accumulator-less symbol simply leaves the summary empty.
    const [summary, setSummary] = useState<AccumulatorContractSummary>(EMPTY_CONTRACT_SUMMARY);
    useEffect(() => {
        const api = api_base?.api;
        if (!api || !symbol || !Number.isFinite(config.baseStake) || config.baseStake <= 0
            || !Number.isFinite(config.accumulatorGrowthRate) || config.accumulatorGrowthRate <= 0) {
            setSummary(EMPTY_CONTRACT_SUMMARY);
            return undefined;
        }
        let cancelled = false;
        let subscriptionId: string | null = null;
        let messageSubscription: { unsubscribe?: () => void } | null = null;

        setSummary(EMPTY_CONTRACT_SUMMARY);

        const handleProposal = (payload: AccumulatorSettingsProposalMessage) => {
            if (cancelled) return;
            const proposal = payload?.proposal;
            if (!proposal) return;
            const details = proposal.contract_details;
            const maxPayout = Number(details?.maximum_payout ?? proposal.validation_params?.payout?.max ?? 0);
            const maxTicks = Number(details?.maximum_ticks ?? proposal.validation_params?.max_ticks ?? 0);
            setSummary({
                hasProposal: true,
                maxPayout: Number.isFinite(maxPayout) ? maxPayout : 0,
                maxTicks: Number.isFinite(maxTicks) ? maxTicks : 0,
                barrierPercentage: details?.tick_size_barrier_percentage !== undefined
                    ? `±${details.tick_size_barrier_percentage}`
                    : '',
            });
        };

        const start = async () => {
            try {
                const request: Record<string, unknown> = {
                    proposal: 1,
                    amount: config.baseStake,
                    basis: 'stake',
                    contract_type: 'ACCU',
                    currency,
                    symbol,
                    growth_rate: config.accumulatorGrowthRate,
                    subscribe: 1,
                };
                if (config.accumulatorTakeProfitEnabled && config.accumulatorTakeProfit > 0) {
                    request.limit_order = { take_profit: config.accumulatorTakeProfit };
                }
                const first = await api.send(request) as AccumulatorSettingsProposalMessage;
                if (cancelled) return;
                handleProposal(first);
                subscriptionId = first?.subscription?.id ?? null;
                if (subscriptionId) {
                    messageSubscription = api.onMessage()?.subscribe(({ data }: { data: AccumulatorSettingsProposalMessage }) => {
                        if (cancelled || data?.msg_type !== 'proposal') return;
                        if (subscriptionId && data?.subscription?.id !== subscriptionId) return;
                        handleProposal(data);
                    }) ?? null;
                }
            } catch {
                // A closed market or an accumulator-less symbol simply
                // leaves the summary empty — the card keeps working.
                if (!cancelled) setSummary(EMPTY_CONTRACT_SUMMARY);
            }
        };
        start();

        return () => {
            cancelled = true;
            messageSubscription?.unsubscribe?.();
            messageSubscription = null;
            if (subscriptionId && api_base?.api) {
                try { api_base.api.send({ forget: subscriptionId }); } catch { /* best-effort */ }
            }
            subscriptionId = null;
        };
    }, [symbol, currency, config.baseStake, config.accumulatorGrowthRate, config.accumulatorTakeProfitEnabled, config.accumulatorTakeProfit]);

    return (
        <CollapsibleCard title='Accumulator Settings' subtitle='Growth rate per tick and the optional take-profit' defaultOpen>
            <div className='dtl__config'>
                {/* Growth rate — the market's own growth_rate_range, one
                    per-tick percentage the stake and the barrier grow by. */}
                <div className='dtl__config-field'>
                    <span className='dtl__mm-labelrow'>
                        <label className='dtl__field-label'>Growth rate</label>
                        <QuestionHint
                            label='Growth rate'
                            text='Your stake grows by the selected percentage for each tick that stays within the barrier range.'
                        />
                    </span>
                    <DropdownField
                        label=''
                        value={String(selectedGrowth)}
                        options={growthRateOptions.map(option => ({ value: String(option.value), label: option.label }))}
                        onChange={value => updateConfig(contractType, { accumulatorGrowthRate: Number(value) })}
                        disabled={sessionIsRunning}
                        noLabel
                    />
                </div>
                {/* Take profit — optional: empty means no limit. */}
                <div className='dtl__config-field'>
                    <span className='dtl__mm-labelrow'>
                        <label className='dtl__field-label'>Take profit</label>
                        <QuestionHint
                            label='Take profit'
                            text='The contract closes automatically when your profit reaches this amount. Leave empty for no limit.'
                        />
                    </span>
                    <div className='dtl__mm-input-wrap'>
                        <input
                            className='dtl__mm-input'
                            type='number'
                            aria-label='Take profit'
                            placeholder='-'
                            min={0}
                            step={0.01}
                            disabled={sessionIsRunning}
                            value={takeProfitInput}
                            onChange={event => handleTakeProfitChange(event.target.value)}
                            onKeyDown={event => {
                                if (['e', 'E', '+', '-'].includes(event.key)) event.preventDefault();
                            }}
                        />
                        <span className='dtl__mm-suffix'>{currency}</span>
                    </div>
                </div>
                {/* Contract info summary — skeleton while waiting for the
                    proposal, then the live contract terms. */}
                {!summary.hasProposal ? (
                    <div className='dtl__accu-proposal dtl__accu-proposal--skeleton' aria-hidden>
                        <div className='dtl__accu-proposal-row'>
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-lg' />
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-md' />
                        </div>
                        <div className='dtl__accu-proposal-row'>
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-md' />
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-sm' />
                        </div>
                        <div className='dtl__accu-proposal-row'>
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-xl' />
                            <span className='dtl__accu-skeleton dtl__accu-skeleton--w-md' />
                        </div>
                    </div>
                ) : (
                    <div className='dtl__accu-proposal'>
                        <div className='dtl__accu-proposal-row'>
                            <span className='dtl__accu-proposal-label'>Max. payout</span>
                            <span className='dtl__accu-proposal-value'>
                                {summary.maxPayout.toFixed(2)} {currency}
                            </span>
                        </div>
                        {summary.barrierPercentage && (
                            <div className='dtl__accu-proposal-row'>
                                <span className='dtl__accu-proposal-label'>Barrier</span>
                                <span className='dtl__accu-proposal-value'>{summary.barrierPercentage}</span>
                            </div>
                        )}
                        {summary.maxTicks > 0 && (
                            <div className='dtl__accu-proposal-row'>
                                <span className='dtl__accu-proposal-label'>Max. duration</span>
                                <span className='dtl__accu-proposal-value'>{summary.maxTicks} ticks</span>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </CollapsibleCard>
    );
};

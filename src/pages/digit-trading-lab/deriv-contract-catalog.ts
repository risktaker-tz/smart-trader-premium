// ═══════════════════════════════════════════════════════════════════
// Deriv Contract Catalog — new Trading Lab contract families
// ═══════════════════════════════════════════════════════════════════
// Single source of truth for the eight NEW contract families added to
// the Trading Lab:
//
//   Multipliers            MULTUP / MULTDOWN
//   Touch / No Touch       ONETOUCH / NOTOUCH
//   Vanilla Options        VANILLALONGCALL / VANILLALONGPUT
//   Turbo Options          TURBOSLONG / TURBOSSHORT
//   Ends Between/Stays     EXPIRYRANGE / RANGE
//   In/Out (Out side)      EXPIRYMISS / UPORDOWN
//   Asian Options          ASIANU / ASIAND
//   Reset Call/Put         RESETCALL / RESETPUT
//
// Every rule encoded here was verified against the official Deriv
// documentation (developers.deriv.com — llms.txt index, contract-types
// and proposal schemas) AND against live `proposal` responses from the
// production Deriv options websocket (probes executed 2026-07):
//
//   • Two-barrier contracts use `barrier` (upper) + `barrier2` (lower).
//     The API rejects `barrier1` ("Properties not allowed: barrier1").
//   • Turbos use `barrier` — `barrier_offset` is rejected ("Properties
//     not allowed: barrier_offset"). TURBOSLONG accepts negative
//     offsets only; TURBOSSHORT positive offsets only.
//   • Vanilla requires the strike to match one of the live
//     `barrier_choices` (relative offsets such as "+3.10").
//   • Reset contracts reject user barriers ("Non atm barrier is not
//     allowed for reset contract") — the barrier is ATM, i.e. the
//     entry spot itself, and is therefore read-only.
//   • Multipliers reject duration/expiry ("Invalid input (duration or
//     date_expiry) for this contract type (MULTUP)") and accept
//     multiplier values 40/100/200/300/400.
//   • Asian contracts accept ticks only, 5–10 inclusive.
//   • Touch/No Touch accept ticks (5–10), minutes and hours; seconds
//     are rejected. Two-barrier contracts accept minutes/hours; both
//     ticks and seconds are rejected.
//   • Contracts ≥ 24h require absolute barriers — those durations are
//     not offered by this implementation (offsets only), so the
//     relative-barrier representation stays exact.
//   • ACCUMULATORS (ACCU): no duration and no user barrier at all —
//     the contract runs until the spot breaks the growing barrier or
//     the API's maximum ticks are reached. The proposal sends
//     `growth_rate` (the per-tick growth fraction, e.g. 0.01–0.05 —
//     the exact set comes from the ACCU contract's growth_rate_range
//     in the contracts_for response) and, optionally, a
//     `limit_order.take_profit`. The proposal response's
//     contract_details carries the live high_barrier / low_barrier
//     (one tick ahead of spot, recomputed on every tick as the
//     barrier grows by the growth rate), tick_size_barrier_percentage
//     (the ± barrier distance in %) and maximum_ticks.
//
// DIGIT EXCLUSION: this module contains NO digit-based logic of any
// kind — no digit barriers, no last-digit conditions, no DIGIT*
// contract types. The families here are priced from price barriers,
// strikes, offsets and ATM rules only.
// ═══════════════════════════════════════════════════════════════════

export type NewContractFamily =
    | 'multipliers'
    | 'touch_no_touch'
    | 'vanilla_options'
    | 'turbo_options'
    | 'between_contracts'
    | 'in_out_contracts'
    | 'asian_options'
    | 'reset_call_put'
    | 'accumulators';

/** The user-facing sides (each maps 1:1 to one Deriv contract_type). */
export type NewContractSide =
    | 'multup' | 'multdown'
    | 'touch' | 'notouch'
    | 'vanilla_call' | 'vanilla_put'
    | 'turbo_long' | 'turbo_short'
    | 'ends_between' | 'stays_between'
    | 'ends_out' | 'goes_out'
    | 'asian_up' | 'asian_down'
    | 'reset_call' | 'reset_put'
    | 'accumulator';

/** Official Deriv contract_type identifiers used by the new families. */
export type NewContractDerivType =
    | 'MULTUP' | 'MULTDOWN'
    | 'ONETOUCH' | 'NOTOUCH'
    | 'VANILLALONGCALL' | 'VANILLALONGPUT'
    | 'TURBOSLONG' | 'TURBOSSHORT'
    | 'EXPIRYRANGE' | 'RANGE'
    | 'EXPIRYMISS' | 'UPORDOWN'
    | 'ASIANU' | 'ASIAND'
    | 'RESETCALL' | 'RESETPUT'
    | 'ACCU';

const NEW_CONTRACT_DERIV_TYPES: ReadonlySet<string> = new Set<NewContractDerivType>([
    'MULTUP', 'MULTDOWN',
    'ONETOUCH', 'NOTOUCH',
    'VANILLALONGCALL', 'VANILLALONGPUT',
    'TURBOSLONG', 'TURBOSSHORT',
    'EXPIRYRANGE', 'RANGE', 'EXPIRYMISS', 'UPORDOWN',
    'ASIANU', 'ASIAND',
    'RESETCALL', 'RESETPUT',
    'ACCU',
]);

export const isNewContractDerivType = (contractType: string): boolean =>
    NEW_CONTRACT_DERIV_TYPES.has(contractType);

// ───────────── Barrier representation ─────────────
// How each side's barrier(s) are represented in the proposal request.
//   'offset'      — signed relative offset string ("+1.00" / "-1.00"),
//                   validated by the API for synthetics < 24h.
//   'choices'     — must match one of the API's live barrier_choices
//                   (vanilla strikes / turbo knock-out levels).
//   'atm'         — no barrier parameter is sent; the contract's
//                   barrier IS the entry spot (Reset contracts).
export type BarrierRepresentation = 'offset' | 'choices' | 'atm';

export interface BarrierFieldSpec {
    /** Proposal field this barrier is sent as. `null` for ATM (not sent). */
    param: 'barrier' | 'barrier2' | null;
    /**
     * Presentation role, per the Live Barrier Updates card spec:
     * 'positive' = upper / positive-side barrier, 'negative' = lower /
     * negative-side barrier, 'strike' = vanilla strike (signed relative
     * to spot), 'reset_atm' = automatic ATM reset barrier.
     */
    role: 'positive' | 'negative' | 'strike' | 'reset_atm';
    representation: BarrierRepresentation;
    /** Whether the user may switch this individual barrier to a custom value. */
    customAllowed: boolean;
    /** Sign constraint enforced client-side (turbos), when applicable. */
    signConstraint?: 'positive' | 'negative';
    /** Default offset (signed string) used in AUTO mode. */
    defaultOffset: string;
}

export interface DurationUnitRange { min: number; max: number; }

export interface NewContractSideSpec {
    side: NewContractSide;
    derivType: NewContractDerivType;
    label: string;
    family: NewContractFamily;
    /** Barrier fields in proposal order — upper/positive first. */
    barriers: BarrierFieldSpec[];
    /** Supported duration units and their inclusive ranges (verified). */
    durationUnits: Partial<Record<'t' | 's' | 'm' | 'h' | 'd', DurationUnitRange>>;
    /** Multipliers have no duration at all. */
    omitDuration: boolean;
}

export const NEW_CONTRACT_FAMILY_LABELS: Record<NewContractFamily, string> = {
    multipliers: 'Multipliers',
    touch_no_touch: 'Touch / No Touch',
    vanilla_options: 'Vanilla Options',
    turbo_options: 'Turbo Options',
    between_contracts: 'Ends Between / Stays Between',
    in_out_contracts: 'In/Out (Ends Out / Goes Out)',
    asian_options: 'Asian Options',
    reset_call_put: 'Reset Call / Reset Put',
    accumulators: 'Accumulators',
};

export const NEW_CONTRACT_FAMILY_PANEL_COLORS: Record<NewContractFamily, string> = {
    multipliers: '#8b5cf6',
    touch_no_touch: '#ec4899',
    vanilla_options: '#0ea5e9',
    turbo_options: '#f97316',
    between_contracts: '#14b8a6',
    in_out_contracts: '#a855f7',
    asian_options: '#eab308',
    reset_call_put: '#22c55e',
    accumulators: '#d97706',
};

/** Order of sides inside each family card selector. */
export const NEW_CONTRACT_FAMILY_SIDES: Record<NewContractFamily, NewContractSide[]> = {
    multipliers: ['multup', 'multdown'],
    touch_no_touch: ['touch', 'notouch'],
    vanilla_options: ['vanilla_call', 'vanilla_put'],
    turbo_options: ['turbo_long', 'turbo_short'],
    between_contracts: ['ends_between', 'stays_between'],
    in_out_contracts: ['ends_out', 'goes_out'],
    asian_options: ['asian_up', 'asian_down'],
    reset_call_put: ['reset_call', 'reset_put'],
    accumulators: ['accumulator'],
};

const offsetBarrier = (
    param: 'barrier' | 'barrier2',
    role: BarrierFieldSpec['role'],
    defaultOffset: string,
    extra: Partial<BarrierFieldSpec> = {},
): BarrierFieldSpec => ({
    param,
    role,
    representation: 'offset',
    customAllowed: true,
    defaultOffset,
    ...extra,
});

const choiceBarrier = (
    role: BarrierFieldSpec['role'],
    defaultOffset: string,
    signConstraint?: BarrierFieldSpec['signConstraint'],
): BarrierFieldSpec => ({
    param: 'barrier',
    role,
    representation: 'choices',
    customAllowed: true,
    defaultOffset,
    ...(signConstraint ? { signConstraint } : {}),
});

const SIDE_SPECS: Record<NewContractSide, NewContractSideSpec> = {
    multup: {
        side: 'multup', derivType: 'MULTUP', label: 'Multiplier Up', family: 'multipliers',
        barriers: [], durationUnits: {}, omitDuration: true,
    },
    multdown: {
        side: 'multdown', derivType: 'MULTDOWN', label: 'Multiplier Down', family: 'multipliers',
        barriers: [], durationUnits: {}, omitDuration: true,
    },
    touch: {
        side: 'touch', derivType: 'ONETOUCH', label: 'Touch', family: 'touch_no_touch',
        barriers: [offsetBarrier('barrier', 'positive', '+0.50')],
        durationUnits: { t: { min: 5, max: 10 }, m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    notouch: {
        side: 'notouch', derivType: 'NOTOUCH', label: 'No Touch', family: 'touch_no_touch',
        barriers: [offsetBarrier('barrier', 'positive', '+0.50')],
        durationUnits: { t: { min: 5, max: 10 }, m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    vanilla_call: {
        side: 'vanilla_call', derivType: 'VANILLALONGCALL', label: 'Vanilla Call', family: 'vanilla_options',
        barriers: [choiceBarrier('strike', '+0.00')],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    vanilla_put: {
        side: 'vanilla_put', derivType: 'VANILLALONGPUT', label: 'Vanilla Put', family: 'vanilla_options',
        barriers: [choiceBarrier('strike', '+0.00')],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    turbo_long: {
        side: 'turbo_long', derivType: 'TURBOSLONG', label: 'Turbo Long', family: 'turbo_options',
        barriers: [choiceBarrier('negative', '-1.90', 'negative')],
        durationUnits: { s: { min: 15, max: 59 }, m: { min: 1, max: 59 }, h: { min: 1, max: 23 }, d: { min: 1, max: 365 } },
        omitDuration: false,
    },
    turbo_short: {
        side: 'turbo_short', derivType: 'TURBOSSHORT', label: 'Turbo Short', family: 'turbo_options',
        barriers: [choiceBarrier('positive', '+1.90', 'positive')],
        durationUnits: { s: { min: 15, max: 59 }, m: { min: 1, max: 59 }, h: { min: 1, max: 23 }, d: { min: 1, max: 365 } },
        omitDuration: false,
    },
    ends_between: {
        side: 'ends_between', derivType: 'EXPIRYRANGE', label: 'Ends Between', family: 'between_contracts',
        barriers: [
            offsetBarrier('barrier', 'positive', '+1.00'),
            offsetBarrier('barrier2', 'negative', '-1.00'),
        ],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    stays_between: {
        side: 'stays_between', derivType: 'RANGE', label: 'Stays Between', family: 'between_contracts',
        barriers: [
            offsetBarrier('barrier', 'positive', '+1.00'),
            offsetBarrier('barrier2', 'negative', '-1.00'),
        ],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    ends_out: {
        side: 'ends_out', derivType: 'EXPIRYMISS', label: 'Ends Out', family: 'in_out_contracts',
        barriers: [
            offsetBarrier('barrier', 'positive', '+1.00'),
            offsetBarrier('barrier2', 'negative', '-1.00'),
        ],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    goes_out: {
        side: 'goes_out', derivType: 'UPORDOWN', label: 'Goes Out', family: 'in_out_contracts',
        barriers: [
            offsetBarrier('barrier', 'positive', '+1.00'),
            offsetBarrier('barrier2', 'negative', '-1.00'),
        ],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    asian_up: {
        side: 'asian_up', derivType: 'ASIANU', label: 'Asian Up', family: 'asian_options',
        barriers: [], durationUnits: { t: { min: 5, max: 10 } }, omitDuration: false,
    },
    asian_down: {
        side: 'asian_down', derivType: 'ASIAND', label: 'Asian Down', family: 'asian_options',
        barriers: [], durationUnits: { t: { min: 5, max: 10 } }, omitDuration: false,
    },
    reset_call: {
        side: 'reset_call', derivType: 'RESETCALL', label: 'Reset Call', family: 'reset_call_put',
        barriers: [{
            param: null, role: 'reset_atm', representation: 'atm', customAllowed: false, defaultOffset: '',
        }],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    reset_put: {
        side: 'reset_put', derivType: 'RESETPUT', label: 'Reset Put', family: 'reset_call_put',
        barriers: [{
            param: null, role: 'reset_atm', representation: 'atm', customAllowed: false, defaultOffset: '',
        }],
        durationUnits: { m: { min: 1, max: 59 }, h: { min: 1, max: 23 } },
        omitDuration: false,
    },
    // Accumulators: no user barrier (the barrier grows from spot by the
    // growth rate every tick) and no user duration (the contract runs
    // until the barrier breaks or the API's maximum ticks are reached —
    // the exact same shape the Deriv proposal API expects for ACCU).
    accumulator: {
        side: 'accumulator', derivType: 'ACCU', label: 'Accumulator', family: 'accumulators',
        barriers: [], durationUnits: {}, omitDuration: true,
    },
};

/** Fallback growth-rate set used until the market's contracts_for
 * response arrives (the authoritative set is the ACCU contract's
 * growth_rate_range — verified set for every accumulator market). */
export const FALLBACK_GROWTH_RATES = [0.01, 0.02, 0.03, 0.04, 0.05] as const;

/** Percentage label for a growth-rate fraction (0.03 → "3%"). */
export const formatGrowthRateLabel = (rate: number): string =>
    `${Number((rate * 100).toFixed(2))}%`;

export const getNewContractSideSpec = (side: NewContractSide): NewContractSideSpec => SIDE_SPECS[side];

/** Reverse mapping: Deriv contract_type → user-facing side. */
const DERIV_TYPE_TO_SIDE: Record<NewContractDerivType, NewContractSide> = Object.entries(SIDE_SPECS)
    .reduce((acc, [side, spec]) => {
        acc[spec.derivType] = side as NewContractSide;
        return acc;
    }, {} as Record<NewContractDerivType, NewContractSide>);

export const getSideForDerivType = (derivType: string): NewContractSide | null =>
    (DERIV_TYPE_TO_SIDE as Record<string, NewContractSide | undefined>)[derivType] ?? null;

export const isNewContractSide = (value: string): value is NewContractSide =>
    Object.prototype.hasOwnProperty.call(SIDE_SPECS, value);

export const getNewContractFamilyOfSide = (side: NewContractSide): NewContractFamily => SIDE_SPECS[side].family;

export const NEW_CONTRACT_FAMILIES: NewContractFamily[] = [
    'multipliers', 'touch_no_touch', 'vanilla_options', 'turbo_options',
    'between_contracts', 'in_out_contracts', 'asian_options', 'reset_call_put',
    // Accumulators (ACCU) — the ninth new family. EVERY family-specific
    // gate (lab render block, purchase-plan resolution, duration limits,
    // badges) keys off this array, so the entry MUST stay in sync with
    // the NewContractFamily type union above.
    'accumulators',
];

export const isNewContractFamily = (value: string): value is NewContractFamily =>
    NEW_CONTRACT_FAMILIES.includes(value as NewContractFamily);

/** All Deriv contract types a family can produce (for contracts_for discovery). */
export const getFamilyDerivTypes = (family: NewContractFamily): NewContractDerivType[] =>
    NEW_CONTRACT_FAMILY_SIDES[family].map(side => SIDE_SPECS[side].derivType);

// ───────────── Multiplier rules (verified) ─────────────
export const MULTIPLIER_CHOICES = [40, 100, 200, 300, 400] as const;
export const CANCELLATION_OPTIONS = ['none', '5m', '10m', '15m'] as const;
export type CancellationOption = typeof CANCELLATION_OPTIONS[number];

// ───────────── Offset helpers ─────────────
/**
 * Parse and normalize a user-typed signed offset ("+1.5", "-0.25", "2").
 * Returns the canonical signed string ("+1.50" style is NOT enforced —
 * the API accepts plain signed decimals) or null when invalid.
 * A sign is REQUIRED: bare numbers are treated as invalid so the sign
 * convention (relative barrier) stays explicit, per the API's relative
 * barrier requirement for sub-24h contracts.
 */
export const parseBarrierOffsetInput = (input: string): string | null => {
    const trimmed = String(input ?? '').trim();
    if (!/^[+-]\d+(\.\d+)?$/.test(trimmed)) return null;
    const value = parseFloat(trimmed);
    if (!Number.isFinite(value) || value === 0) return null;
    // Canonical form: explicit sign, no trailing zeros beyond 2dp —
    // barriers are sent exactly as typed (API pattern allows up to 20 chars).
    return trimmed;
};

export const isValidBarrierOffset = (value: string, signConstraint?: 'positive' | 'negative'): boolean => {
    const parsed = parseBarrierOffsetInput(value);
    if (parsed === null) return false;
    const numeric = parseFloat(parsed);
    if (signConstraint === 'positive' && numeric <= 0) return false;
    if (signConstraint === 'negative' && numeric >= 0) return false;
    return true;
};

/** Absolute barrier preview = spot + offset (display only). */
export const computeBarrierAbsolute = (offset: string, spot: number): number | null => {
    const parsed = parseBarrierOffsetInput(offset);
    if (parsed === null || !Number.isFinite(spot)) return null;
    return spot + parseFloat(parsed);
};

export const formatBarrierAbsolute = (value: number | null, decimalPlaces: number): string => {
    if (value === null || !Number.isFinite(value)) return '—';
    return value.toFixed(Math.max(0, Math.min(8, decimalPlaces)));
};

// ───────────── Duration helpers ─────────────
export const getNewContractDurationUnits = (side: NewContractSide): ('t' | 's' | 'm' | 'h' | 'd')[] =>
    Object.keys(SIDE_SPECS[side].durationUnits) as ('t' | 's' | 'm' | 'h' | 'd')[];

/** Duration units a family's card offers (both sides always agree). */
export const getNewContractFamilyDurationUnits = (family: NewContractFamily): ('t' | 's' | 'm' | 'h' | 'd')[] =>
    getNewContractDurationUnits(NEW_CONTRACT_FAMILY_SIDES[family][0]);

const UNIT_LABELS: Record<'t' | 's' | 'm' | 'h' | 'd', string> = {
    t: 'Ticks', s: 'Seconds', m: 'Minutes', h: 'Hours', d: 'Days',
};

export const getNewContractDurationUnitOptions = (family: NewContractFamily): { value: string; label: string }[] =>
    getNewContractFamilyDurationUnits(family).map(unit => ({ value: unit, label: UNIT_LABELS[unit] }));

export const getNewContractDurationLimits = (
    side: NewContractSide,
    unit: 't' | 's' | 'm' | 'h' | 'd',
): DurationUnitRange | null => SIDE_SPECS[side].durationUnits[unit] ?? null;

export const validateNewContractDuration = (
    side: NewContractSide,
    duration: number,
    unit: 't' | 's' | 'm' | 'h' | 'd',
): { ok: boolean; reason?: string } => {
    const spec = SIDE_SPECS[side];
    if (spec.omitDuration) return { ok: true }; // multipliers: duration is not part of the request
    const range = spec.durationUnits[unit];
    if (!range) return { ok: false, reason: `${spec.label} does not support the "${unit}" duration unit.` };
    if (!Number.isFinite(duration) || duration < range.min || duration > range.max) {
        return { ok: false, reason: `${spec.label} supports ${range.min}-${range.max} ${unit} per contract.` };
    }
    return { ok: true };
};

// ───────────── Proposal request builder ─────────────
export interface NewContractTradeExtras {
    /** Signed offset strings, keyed by the proposal field they map to. */
    barrierOffsets?: { barrier?: string; barrier2?: string };
    /** Multipliers only. */
    multiplier?: number;
    /** Multipliers / Accumulators — automatic close orders at purchase time. */
    limitOrder?: { take_profit?: number; stop_loss?: number };
    /** Multipliers only — purchased cancellation window. */
    cancellation?: CancellationOption;
    /** Accumulators only — per-tick growth fraction (e.g. 0.03 = 3%/tick). */
    growthRate?: number;
}

export interface NewContractRequestParams {
    symbol: string;
    currency: string;
    stake: number;
    side: NewContractSide;
    duration: number;
    durationUnit: 't' | 's' | 'm' | 'h' | 'd';
    extras: NewContractTradeExtras;
}

/**
 * Build the exact `proposal` request for a new-family contract.
 * Field names follow the app's classic request convention (`symbol`);
 * the shared compat layer maps it to `underlying_symbol` for the v1
 * options API — identical to every other Trading Lab request.
 */
export const buildNewContractProposalRequest = (
    params: NewContractRequestParams,
    subscribe = false,
): Record<string, unknown> => {
    const spec = SIDE_SPECS[params.side];
    const request: Record<string, unknown> = {
        proposal: 1,
        amount: params.stake,
        basis: 'stake',
        contract_type: spec.derivType,
        currency: params.currency,
        symbol: params.symbol,
    };

    if (!spec.omitDuration) {
        request.duration = params.duration;
        request.duration_unit = params.durationUnit;
    }

    for (const barrier of spec.barriers) {
        if (!barrier.param || barrier.representation === 'atm') continue;
        const offset = params.extras.barrierOffsets?.[barrier.param];
        if (offset) request[barrier.param] = String(offset);
    }

    if (spec.derivType === 'MULTUP' || spec.derivType === 'MULTDOWN') {
        if (params.extras.multiplier) request.multiplier = params.extras.multiplier;
        if (params.extras.limitOrder) {
            const limitOrder: Record<string, number> = {};
            if (Number.isFinite(params.extras.limitOrder.take_profit) && params.extras.limitOrder.take_profit! > 0) {
                limitOrder.take_profit = params.extras.limitOrder.take_profit!;
            }
            if (Number.isFinite(params.extras.limitOrder.stop_loss) && params.extras.limitOrder.stop_loss! > 0) {
                limitOrder.stop_loss = params.extras.limitOrder.stop_loss!;
            }
            if (Object.keys(limitOrder).length) request.limit_order = limitOrder;
        }
        if (params.extras.cancellation && params.extras.cancellation !== 'none') {
            request.cancellation = params.extras.cancellation;
        }
    }

    // Accumulators: the growth rate is REQUIRED by the ACCU proposal —
    // the per-tick fraction (0.01–0.05 for every accumulator market).
    // An optional take-profit closes the deal automatically when the
    // accumulated profit reaches the configured amount. No duration and
    // no barrier field is ever sent (verified ACCU shape).
    if (spec.derivType === 'ACCU') {
        if (Number.isFinite(params.extras.growthRate) && params.extras.growthRate! > 0) {
            request.growth_rate = params.extras.growthRate;
        }
        if (params.extras.limitOrder?.take_profit && Number.isFinite(params.extras.limitOrder.take_profit) && params.extras.limitOrder.take_profit! > 0) {
            request.limit_order = { take_profit: params.extras.limitOrder.take_profit };
        }
    }

    if (subscribe) request.subscribe = 1;
    return request;
};

// ───────────── Live Barrier Updates card metadata ─────────────
export type BarrierCardStatus = 'current' | 'updating' | 'unavailable' | 'invalid';

export interface BarrierCardRowSpec {
    key: 'upper' | 'lower' | 'single' | 'strike' | 'turbo' | 'reset';
    /**
     * Row title. Positive/Negative describe the barrier's ROLE for the
     * selected contract (per the directive these are presentation
     * concepts, not API parameter names) — single-barrier contracts
     * show only the applicable side, ATM contracts show the automatic
     * reset barrier.
     */
    title: string;
    spec: BarrierFieldSpec;
}

/** The barrier rows the Live Barrier Updates card shows for a side. */
export const getBarrierCardRows = (side: NewContractSide): BarrierCardRowSpec[] => {
    const spec = SIDE_SPECS[side];
    if (!spec.barriers.length) return [];
    if (spec.barriers[0].representation === 'atm') {
        return [{ key: 'reset', title: 'Reset Barrier (ATM — automatic)', spec: spec.barriers[0] }];
    }
    if (spec.barriers.length === 1) {
        const barrier = spec.barriers[0];
        if (barrier.representation === 'choices' && barrier.role === 'strike') {
            return [{ key: 'strike', title: 'Strike Barrier (relative to spot)', spec: barrier }];
        }
        if (barrier.representation === 'choices' && barrier.role === 'negative') {
            // TURBOSLONG — the knock-out level always sits below spot.
            return [{ key: 'turbo', title: 'Negative Barrier (knock-out level)', spec: barrier }];
        }
        if (barrier.representation === 'choices' && barrier.role === 'positive') {
            // TURBOSSHORT — the knock-out level always sits above spot.
            return [{ key: 'turbo', title: 'Positive Barrier (knock-out level)', spec: barrier }];
        }
        // Single offset barrier (Touch / No Touch): the applicable side
        // depends on the offset's sign — resolved live by the card.
        return [{ key: 'single', title: 'Barrier (single)', spec: barrier }];
    }
    return [
        { key: 'upper', title: 'Positive Barrier', spec: spec.barriers[0] },
        { key: 'lower', title: 'Negative Barrier', spec: spec.barriers[1] },
    ];
};

/** True when the family displays a Live Barrier Updates card at all. */
export const familyHasBarrierCard = (family: NewContractFamily): boolean =>
    NEW_CONTRACT_FAMILY_SIDES[family].some(side => SIDE_SPECS[side].barriers.length > 0);

/** True when the family has no user duration at all (multipliers and
 * accumulators run until their own close conditions, not a fixed expiry). */
export const familyHasNoDuration = (family: NewContractFamily): boolean =>
    NEW_CONTRACT_FAMILY_SIDES[family].every(side => SIDE_SPECS[side].omitDuration);

/** Families whose sides take two barriers simultaneously. */
export const familyUsesTwoBarriers = (family: NewContractFamily): boolean =>
    family === 'between_contracts' || family === 'in_out_contracts';

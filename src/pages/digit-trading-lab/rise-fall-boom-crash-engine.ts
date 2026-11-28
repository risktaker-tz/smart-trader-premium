/**
 * Rise/Fall Boom and Crash Indices — capability engine (pure logic).
 *
 * An application-level contract interface for the standard Deriv Rise/Fall
 * option (CALL / PUT) on the Boom / Crash indices. It introduces no new
 * provider contract: every purchase still goes through the shared
 * proposal → buy pipeline with contract_type CALL (Rise) / PUT (Fall).
 *
 * Everything the interface offers is derived from live provider metadata, so
 * the list follows Deriv's actual catalogue (additions appear, removals and
 * suspensions disappear) without a redeploy:
 *   • `active_symbols` → which symbols belong to the Boom / Crash family.
 *   • `contracts_for`  → which of them offer standard Rise/Fall, in which
 *     direction, and with which duration regimes. The provider advertises
 *     ONE ENTRY PER REGIME, tagged by `expiry_type`:
 *       tick     → tick durations (1t … 10t)        → unit "t"
 *       intraday → time durations inside the entry  → units s / m / h
 *       daily    → end-of-day expiries (1d … 365d)  → unit "d"
 *     Boom / Crash indices currently advertise the intraday regime only,
 *     which is exactly what the proposal API accepts for them (ticks and
 *     days are rejected there, and accepted on Volatility / Jump indices,
 *     which do advertise those regimes).
 *
 * Minimum and maximum come from the provider's own bounds. There is no
 * fixed cap — the 15-second ceiling of the original Rise/Fall interface is
 * NOT inherited — and no invented increment: the proposal API accepts
 * whole-number durations only, so the step is always 1. A bound the provider
 * did not state (or that cannot be parsed) never becomes "unlimited": the
 * unit is simply not offered.
 */
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import type { ContractTypeConfig, DigitContractType, DurationUnit } from './digit-trading-engine';

export const RISE_FALL_BOOM_CRASH: DigitContractType = 'rise_fall_boom_crash';
export const RISE_FALL_BOOM_CRASH_LABEL = 'Rise/Fall Boom and Crash Indices';

/** How long one provider answer may authorise purchases. */
export const BOOM_CRASH_FRESH_MS = 10 * 60 * 1000;
/** Minimum spacing between two discovery runs (coalesces reconnect, account and activation triggers). */
export const BOOM_CRASH_MIN_REFRESH_INTERVAL_MS = 30 * 1000;
/** Background re-verification cadence while the interface (or its run) is active. */
export const BOOM_CRASH_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const BOOM_CRASH_REQUEST_TIMEOUT_MS = 10 * 1000;
const BOOM_CRASH_CONCURRENCY = 5;

export type BoomCrashDirection = 'rise' | 'fall';
export type BoomCrashUnit = 't' | 's' | 'm' | 'h' | 'd';
export interface BoomCrashRange {
    min: number;
    max: number;
}
/** Inclusive whole-number ranges per duration unit; several ranges = non-contiguous regimes. */
export type BoomCrashUnitRanges = Partial<Record<BoomCrashUnit, BoomCrashRange[]>>;

export interface BoomCrashRegime {
    expiryType: string;
    minRaw: string;
    maxRaw: string;
    minSeconds: number | null;
    maxSeconds: number | null;
    minTicks: number | null;
    maxTicks: number | null;
}
export interface BoomCrashDirectionCapability {
    contractType: 'CALL' | 'PUT';
    regimes: BoomCrashRegime[];
}
export interface BoomCrashMarket {
    symbol: string;
    displayName: string;
    exchangeIsOpen: boolean;
    isTradingSuspended: boolean;
    rise: BoomCrashDirectionCapability | null;
    fall: BoomCrashDirectionCapability | null;
    /** Epoch (ms) of the provider answer this capability comes from. */
    verifiedAt: number;
}

export interface BoomCrashDiscoverySnapshot {
    status: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
    /** A discovery run is in progress (existing markets stay on screen). */
    refreshing: boolean;
    /** Last-known-good list. A market is only trustworthy while it is fresh. */
    markets: BoomCrashMarket[];
    /** Last run that confirmed at least one market. */
    fetchedAt: number | null;
    /** Last run that confirmed the WHOLE list without any failure. */
    completeAt: number | null;
    /** Symbols whose capability could not be re-verified by the last run (rate limit, timeout, error). */
    unverifiedSymbols: string[];
    error: string | null;
}

export const EMPTY_BOOM_CRASH_DISCOVERY: BoomCrashDiscoverySnapshot = {
    status: 'idle',
    refreshing: false,
    markets: [],
    fetchedAt: null,
    completeAt: null,
    unverifiedSymbols: [],
    error: null,
};

export type BoomCrashGateVerdict = { ok: true } | { ok: false; fatal: boolean; reason: string };
export type BoomCrashReconciliation =
    | { kind: 'keep' }
    | { kind: 'update'; patch: Partial<ContractTypeConfig>; notice: string | null }
    | { kind: 'unsupported'; reason: string };

const DURATION_PATTERN = /^(\d+)\s*([smhdt])$/i;
const UNIT_SECONDS: Record<Exclude<BoomCrashUnit, 't'>, number> = { s: 1, m: 60, h: 3600, d: 86400 };
const toSeconds = (entry: { value: number; unit: BoomCrashUnit }): number | null =>
    entry.unit === 't' ? null : entry.value * UNIT_SECONDS[entry.unit];
export const BOOM_CRASH_UNIT_ORDER: BoomCrashUnit[] = ['t', 's', 'm', 'h', 'd'];
const UNIT_LABELS: Record<BoomCrashUnit, [string, string]> = {
    t: ['tick', 'ticks'],
    s: ['second', 'seconds'],
    m: ['minute', 'minutes'],
    h: ['hour', 'hours'],
    d: ['day', 'days'],
};
const DIRECTION_LABELS: Record<BoomCrashDirection, string> = { rise: 'Rise', fall: 'Fall' };

/** `15s` / `2m` / `1d` / `10t` → { value, unit }. Anything else is not a provider duration. */
export function parseProviderDuration(value: unknown): { value: number; unit: BoomCrashUnit } | null {
    const match = DURATION_PATTERN.exec(String(value ?? '').trim());
    if (!match) return null;
    const parsed = Number(match[1]);
    return Number.isSafeInteger(parsed) && parsed > 0 ? { value: parsed, unit: match[2].toLowerCase() as BoomCrashUnit } : null;
}

export function formatBoomCrashDuration(duration: number, unit: BoomCrashUnit): string {
    const [one, many] = UNIT_LABELS[unit] || [String(unit), String(unit)];
    return `${duration} ${duration === 1 ? one : many}`;
}

export function formatBoomCrashRanges(ranges: BoomCrashUnitRanges): string {
    return BOOM_CRASH_UNIT_ORDER.filter(unit => ranges[unit]?.length)
        .map(unit => {
            const list = ranges[unit] || [];
            return `${list.map(range => `${range.min}-${range.max}`).join(', ')} ${UNIT_LABELS[unit][1]}`;
        })
        .join(' · ');
}

/**
 * Candidate = a symbol the provider itself files under the Boom / Crash
 * family. This only decides WHICH symbols are asked about; eligibility is
 * decided by `contracts_for` alone, never by a name.
 */
export function isBoomCrashCandidateSymbol(symbol: Record<string, unknown> | null | undefined): boolean {
    if (!symbol) return false;
    const market = String(symbol.market ?? '').toLowerCase();
    const submarket = String(symbol.submarket ?? '').toLowerCase();
    if (market === 'synthetic_index' && /^(boom|crash)_index$/.test(submarket)) return true;
    return /^(boom|crash)\s*\d+\s*(index)?$/i.test(String(symbol.display_name ?? '').trim());
}

/** Standard Rise/Fall only: the plain CALL / PUT category without a barrier (not vanilla / asian / turbo variants). */
const isStandardRiseFallEntry = (entry: Record<string, unknown>): boolean =>
    entry.contract_category === 'callput' ||
    (entry.contract_category == null && (entry.barrier == null || entry.barrier === ''));

/**
 * Turn one `contracts_for` answer into the market's Rise/Fall capability.
 * Returns null when the provider lists no standard Rise/Fall for it — such a
 * market is NOT eligible and is never shown.
 */
export function buildBoomCrashMarket(
    symbol: Record<string, unknown>,
    response: unknown,
    verifiedAt: number
): BoomCrashMarket | null {
    const code = String(symbol?.symbol ?? '').trim();
    const available = (response as { contracts_for?: { available?: unknown } })?.contracts_for?.available;
    if (!code || !Array.isArray(available)) return null;

    const build = (contractType: 'CALL' | 'PUT'): BoomCrashDirectionCapability | null => {
        const regimes: BoomCrashRegime[] = [];
        available.forEach(entry => {
            if (!entry || typeof entry !== 'object') return;
            const record = entry as Record<string, unknown>;
            if (record.contract_type !== contractType || !isStandardRiseFallEntry(record)) return;
            const min = parseProviderDuration(record.min_contract_duration);
            const max = parseProviderDuration(record.max_contract_duration);
            regimes.push({
                expiryType: String(record.expiry_type ?? ''),
                minRaw: String(record.min_contract_duration ?? ''),
                maxRaw: String(record.max_contract_duration ?? ''),
                minSeconds: min && min.unit !== 't' ? min.value * UNIT_SECONDS[min.unit] : null,
                maxSeconds: max && max.unit !== 't' ? max.value * UNIT_SECONDS[max.unit] : null,
                minTicks: min?.unit === 't' ? min.value : null,
                maxTicks: max?.unit === 't' ? max.value : null,
            });
        });
        return regimes.length ? { contractType, regimes } : null;
    };
    const rise = build('CALL');
    const fall = build('PUT');
    if (!rise && !fall) return null;

    return {
        symbol: code,
        displayName: String(symbol.display_name || code),
        exchangeIsOpen: symbol.exchange_is_open !== 0,
        isTradingSuspended: symbol.is_trading_suspended === 1 || symbol.is_trading_suspended === true,
        rise,
        fall,
        verifiedAt,
    };
}

const addRange = (ranges: BoomCrashUnitRanges, unit: BoomCrashUnit, min: number | null, max: number | null) => {
    // A missing or inconsistent bound never widens the offer.
    if (min == null || max == null || !Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min < 1 || max < min) return;
    (ranges[unit] = ranges[unit] || []).push({ min, max });
};

const mergeRanges = (list: BoomCrashRange[]): BoomCrashRange[] => {
    const merged: BoomCrashRange[] = [];
    [...list].sort((a, b) => a.min - b.min || a.max - b.max).forEach(range => {
        const last = merged[merged.length - 1];
        if (last && range.min <= last.max + 1) last.max = Math.max(last.max, range.max);
        else merged.push({ ...range });
    });
    return merged;
};

/** Units and bounds one direction allows, by regime (`expiry_type`). */
export function getBoomCrashUnitRanges(capability: BoomCrashDirectionCapability | null): BoomCrashUnitRanges {
    const ranges: BoomCrashUnitRanges = {};
    capability?.regimes.forEach(regime => {
        if (regime.expiryType === 'tick') {
            addRange(ranges, 't', regime.minTicks, regime.maxTicks);
        } else if (regime.expiryType === 'intraday' && regime.minSeconds != null && regime.maxSeconds != null) {
            (['s', 'm', 'h'] as const).forEach(unit =>
                addRange(ranges, unit, Math.ceil(regime.minSeconds! / UNIT_SECONDS[unit]), Math.floor(regime.maxSeconds! / UNIT_SECONDS[unit]))
            );
        } else if (regime.expiryType === 'daily' && regime.minSeconds != null && regime.maxSeconds != null) {
            addRange(ranges, 'd', Math.ceil(regime.minSeconds! / UNIT_SECONDS.d), Math.floor(regime.maxSeconds! / UNIT_SECONDS.d));
        }
        // Any other (future) expiry_type offers nothing until it is understood.
    });
    (Object.keys(ranges) as BoomCrashUnit[]).forEach(unit => {
        ranges[unit] = mergeRanges(ranges[unit]!);
    });
    return ranges;
}

/** What ALL given directions allow (both hedge legs must share one duration). */
export function intersectBoomCrashUnitRanges(list: BoomCrashUnitRanges[]): BoomCrashUnitRanges {
    if (!list.length) return {};
    const result: BoomCrashUnitRanges = {};
    BOOM_CRASH_UNIT_ORDER.forEach(unit => {
        const perSet = list.map(ranges => ranges[unit]).filter((ranges): ranges is BoomCrashRange[] => Boolean(ranges));
        if (perSet.length !== list.length) return;
        // A single set (one direction, e.g. Rise only) intersects with itself;
        // the pairwise loop below only runs from the second set on.
        const intersections: BoomCrashRange[] = perSet.length === 1 ? perSet[0].map(range => ({ ...range })) : [];
        if (perSet.length > 1) {
            perSet[0].forEach(a => {
                perSet.slice(1).forEach(ranges => ranges.forEach(b => {
                    const min = Math.max(a.min, b.min);
                    const max = Math.min(a.max, b.max);
                    if (min <= max) intersections.push({ min, max });
                }));
            });
        }
        const merged = mergeRanges(intersections);
        if (merged.length) result[unit] = merged;
    });
    return result;
}

const isInside = (ranges: BoomCrashRange[], value: number) => ranges.some(range => value >= range.min && value <= range.max);

export function validateBoomCrashDuration(
    ranges: BoomCrashUnitRanges,
    duration: number,
    unit: BoomCrashUnit
): { ok: true } | { ok: false; reason: string } {
    const allowed = ranges[unit];
    if (!allowed?.length) {
        return { ok: false, reason: `${UNIT_LABELS[unit][1]} are not a supported duration unit for this market and direction` };
    }
    if (!Number.isSafeInteger(duration) || duration < 1) return { ok: false, reason: 'the duration must be a whole number of at least 1' };
    if (!isInside(allowed, duration)) {
        const bounds = allowed.map(range => (range.min === range.max ? `${range.min}` : `${range.min}-${range.max}`)).join(', ');
        return {
            ok: false,
            reason: `the duration must be ${allowed.length === 1 ? `between ${allowed[0].min} and ${allowed[0].max}` : `one of: ${bounds}`} ${UNIT_LABELS[unit][1]}`,
        };
    }
    return { ok: true };
}

/**
 * The market's own advertised minimum, in the unit the provider advertises
 * it (15s → 15 seconds, 2m → 2 minutes). With several regimes the smallest
 * TIME minimum wins (ticks are not comparable with time and are only used
 * when no time regime exists).
 */
export function getDefaultBoomCrashDuration(capability: BoomCrashDirectionCapability | null): { value: number; unit: BoomCrashUnit } | null {
    const ranges = getBoomCrashUnitRanges(capability);
    const candidates = (capability?.regimes || [])
        .map(regime => parseProviderDuration(regime.minRaw))
        .filter((entry): entry is { value: number; unit: BoomCrashUnit } => Boolean(entry))
        .filter(entry => ranges[entry.unit]?.some(range => entry.value >= range.min && entry.value <= range.max));
    if (!candidates.length) return null;
    const time = candidates.filter(entry => toSeconds(entry) !== null);
    if (!time.length) return candidates[0];
    return time.reduce((smallest, entry) =>
        ((toSeconds(entry) as number) < (toSeconds(smallest) as number) ? entry : smallest)
    );
}

export function getRequiredBoomCrashDirections(
    config: Pick<ContractTypeConfig, 'prediction' | 'riseFallHedging'>
): BoomCrashDirection[] {
    if (config.riseFallHedging === true) return ['rise', 'fall'];
    if (config.prediction === 'rise' || config.prediction === 'fall') return [config.prediction];
    return [];
}

/** Durations allowed for the current choice; with no direction chosen yet, what every available direction allows. */
export function getBoomCrashRangesForConfig(
    market: BoomCrashMarket | null | undefined,
    config: Pick<ContractTypeConfig, 'prediction' | 'riseFallHedging'>
): BoomCrashUnitRanges | null {
    if (!market) return null;
    const required = getRequiredBoomCrashDirections(config);
    const directions = required.length ? required : (['rise', 'fall'] as const).filter(direction => market[direction]);
    const capabilities = directions.map(direction => market[direction]).filter((capability): capability is BoomCrashDirectionCapability => Boolean(capability));
    return capabilities.length ? intersectBoomCrashUnitRanges(capabilities.map(getBoomCrashUnitRanges)) : null;
}

/**
 * Bring the saved duration in line with the market's capability.
 *   • same market and still valid            → keep (ordinary refreshes never reset it)
 *   • new market, or no longer valid         → the market's advertised minimum, with a notice
 *   • the chosen directions share no duration → unsupported (Start stays blocked)
 */
export function reconcileBoomCrashDuration(
    market: BoomCrashMarket,
    config: Pick<ContractTypeConfig, 'prediction' | 'riseFallHedging' | 'purchaseDuration' | 'durationUnit' | 'boomCrashDurationMarketSymbol'>
): BoomCrashReconciliation {
    const required = getRequiredBoomCrashDirections(config);
    if (!required.length) return { kind: 'keep' }; // no direction chosen yet — the purchase gate blocks the trade instead
    const missing = required.filter(direction => !market[direction]);
    if (missing.length) {
        return {
            kind: 'unsupported',
            reason: `${market.displayName} does not offer ${missing.map(direction => DIRECTION_LABELS[direction]).join(' + ')} for Rise/Fall.`,
        };
    }
    const capabilities = required.map(direction => market[direction]).filter((capability): capability is BoomCrashDirectionCapability => Boolean(capability));
    const ranges = intersectBoomCrashUnitRanges(capabilities.map(getBoomCrashUnitRanges));
    if (!Object.keys(ranges).length) {
        return { kind: 'unsupported', reason: `Rise and Fall on ${market.displayName} share no duration unit, so they cannot be hedged together.` };
    }
    const sameMarket = config.boomCrashDurationMarketSymbol === market.symbol;
    const current = validateBoomCrashDuration(ranges, config.purchaseDuration, config.durationUnit as BoomCrashUnit);
    if (sameMarket && current.ok) return { kind: 'keep' };

    // Both hedge legs must satisfy the default: the LARGEST of the advertised minima.
    const candidates = capabilities
        .map(getDefaultBoomCrashDuration)
        .filter(
            (entry): entry is { value: number; unit: BoomCrashUnit } =>
                entry !== null && validateBoomCrashDuration(ranges, entry.value, entry.unit).ok
        );
    const target = candidates.sort((a, b) => (toSeconds(b) ?? -1) - (toSeconds(a) ?? -1))[0];
    if (!target) return { kind: 'unsupported', reason: `${market.displayName} advertises no duration this interface can offer.` };

    const formatted = formatBoomCrashDuration(target.value, target.unit);
    const notice = !config.boomCrashDurationMarketSymbol
        ? null
        : sameMarket
          ? `${market.displayName}: ${formatBoomCrashDuration(config.purchaseDuration, config.durationUnit as BoomCrashUnit)} is no longer offered (${current.ok ? '' : current.reason}); duration set to the market minimum of ${formatted}.`
          : `Market changed to ${market.displayName}; duration set to its minimum of ${formatted}.`;
    return {
        kind: 'update',
        patch: { purchaseDuration: target.value, durationUnit: target.unit as DurationUnit, boomCrashDurationMarketSymbol: market.symbol },
        notice,
    };
}

export function isBoomCrashMarketFresh(market: BoomCrashMarket, now: number = Date.now()): boolean {
    return now - market.verifiedAt <= BOOM_CRASH_FRESH_MS;
}

/** True when the WHOLE list is confirmed recently — only then is "absent" the same as "not eligible". */
export function isBoomCrashListConfirmed(snapshot: BoomCrashDiscoverySnapshot, now: number = Date.now()): boolean {
    return snapshot.completeAt !== null && now - snapshot.completeAt <= BOOM_CRASH_FRESH_MS;
}

/**
 * The single purchase gate of the interface. Every path (manual trade,
 * Start/Stop automation, Rise + Fall hedging, retries) goes through
 * `fireTrade`, so one check here covers them all.
 *   fatal  → the provider CONFIRMED the trade cannot be placed (run stops, nothing is bought)
 *   !fatal → nothing is confirmed yet (run waits; resumes by itself once re-verified)
 */
export function evaluateBoomCrashTradeGate(
    snapshot: BoomCrashDiscoverySnapshot,
    symbol: string | null | undefined,
    config: Pick<ContractTypeConfig, 'prediction' | 'riseFallHedging' | 'purchaseDuration' | 'durationUnit' | 'boomCrashDurationMarketSymbol'>,
    now: number = Date.now()
): BoomCrashGateVerdict {
    const market = symbol ? snapshot.markets.find(entry => entry.symbol === symbol) || null : null;
    if (!market) {
        if (isBoomCrashListConfirmed(snapshot, now)) {
            return {
                ok: false,
                fatal: true,
                reason: `${symbol || 'The current market'} is not offered by Deriv for Rise/Fall on the Boom and Crash indices. Choose a market from the Rise/Fall Boom and Crash Indices list.`,
            };
        }
        return { ok: false, fatal: false, reason: 'market eligibility is not confirmed yet — waiting for Deriv to verify the Boom and Crash Rise/Fall list.' };
    }
    if (market.isTradingSuspended || !market.exchangeIsOpen) {
        return { ok: false, fatal: true, reason: `${market.displayName} is currently closed or suspended for trading.` };
    }
    if (!isBoomCrashMarketFresh(market, now)) {
        return {
            ok: false,
            fatal: false,
            reason: `eligibility of ${market.displayName} was last confirmed ${Math.max(1, Math.round((now - market.verifiedAt) / 60000))} minute(s) ago — new trades wait for the next successful refresh.`,
        };
    }
    const required = getRequiredBoomCrashDirections(config);
    if (!required.length) return { ok: false, fatal: true, reason: 'choose Rise or Fall, or enable Hedging, before trading.' };
    const missing = required.filter(direction => !market[direction]);
    if (missing.length) {
        const offered = (['rise', 'fall'] as const).filter(direction => market[direction]).map(direction => DIRECTION_LABELS[direction]);
        return {
            ok: false,
            fatal: true,
            reason:
                config.riseFallHedging === true
                    ? `Hedging needs both Rise and Fall, but ${market.displayName} offers only ${offered.join(' + ') || 'neither'}. Turn Hedging off or choose another market.`
                    : `${market.displayName} does not offer ${missing.map(direction => DIRECTION_LABELS[direction]).join(' + ')} for Rise/Fall. Choose ${offered[0] || 'another market'}.`,
        };
    }
    const ranges = getBoomCrashRangesForConfig(market, config);
    if (!ranges || !Object.keys(ranges).length) {
        return { ok: false, fatal: true, reason: `Rise and Fall on ${market.displayName} share no duration unit, so they cannot be hedged together.` };
    }
    const check = validateBoomCrashDuration(ranges, config.purchaseDuration, config.durationUnit as BoomCrashUnit);
    if (config.boomCrashDurationMarketSymbol !== market.symbol || !check.ok) {
        // A valid minimum exists → the reconciliation effect is about to apply it.
        if (capabilitiesAdmitAnyDuration(market, required)) {
            return { ok: false, fatal: false, reason: `duration is being set to the market minimum (${check.ok ? 'not yet confirmed for this market' : check.reason}).` };
        }
        return { ok: false, fatal: true, reason: `${market.displayName}: ${check.ok ? 'no valid duration' : check.reason}.` };
    }
    return { ok: true };
}

const capabilitiesAdmitAnyDuration = (market: BoomCrashMarket, required: BoomCrashDirection[]): boolean => {
    const capabilities = required.map(direction => market[direction]).filter((capability): capability is BoomCrashDirectionCapability => Boolean(capability));
    const ranges = intersectBoomCrashUnitRanges(capabilities.map(getBoomCrashUnitRanges));
    return Object.keys(ranges).length > 0;
};

/** Only well-formed remembered values survive a reload. */
export function normalizeBoomCrashConfig(config: ContractTypeConfig): ContractTypeConfig {
    const optionalString = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    return {
        ...config,
        boomCrashMarketSymbol: optionalString(config.boomCrashMarketSymbol),
        boomCrashDurationMarketSymbol: optionalString(config.boomCrashDurationMarketSymbol),
    };
}

export type BoomCrashRequest = (request: Record<string, unknown>) => Promise<unknown>;

/**
 * Discovery store: `active_symbols` → Boom / Crash candidates → one
 * `contracts_for` per candidate. A run never makes the list disappear on a
 * transient problem: a market that could not be re-verified keeps its
 * previous answer (with its ORIGINAL timestamp, so it ages into "stale" and
 * stops authorising trades by itself).
 */
export function createBoomCrashDiscovery(request: BoomCrashRequest) {
    let snapshot: BoomCrashDiscoverySnapshot = { ...EMPTY_BOOM_CRASH_DISCOVERY };
    let candidates: Record<string, unknown>[] | null = null;
    let accountKey = '';
    let inFlight: Promise<BoomCrashDiscoverySnapshot> | null = null;
    let lastStartedAt = 0;
    const listeners = new Set<(snapshot: BoomCrashDiscoverySnapshot) => void>();

    const publish = (next: BoomCrashDiscoverySnapshot) => {
        snapshot = next;
        listeners.forEach(listener => listener(next));
    };

    const send = <T>(payload: Record<string, unknown>): Promise<T> =>
        new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('timeout')), BOOM_CRASH_REQUEST_TIMEOUT_MS);
            Promise.resolve()
                .then(() => request(payload))
                .then(
                    value => {
                        clearTimeout(timer);
                        resolve(value as T);
                    },
                    error => {
                        clearTimeout(timer);
                        reject(error instanceof Error ? error : new Error(String(error)));
                    }
                );
        });

    const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 160);

    const run = async (): Promise<BoomCrashDiscoverySnapshot> => {
        publish({ ...snapshot, refreshing: true, status: snapshot.markets.length ? snapshot.status : 'loading', error: null });
        let listError: string | null = null;
        try {
            const response = await send<{ active_symbols?: unknown; error?: { message?: string } }>({ active_symbols: 'brief' });
            if (!Array.isArray(response?.active_symbols)) throw new Error(response?.error?.message || 'active_symbols unavailable');
            const seen = new Set<string>();
            candidates = (response.active_symbols as Record<string, unknown>[]).filter(symbol => {
                const code = String(symbol?.symbol ?? '');
                if (!code || seen.has(code) || !isBoomCrashCandidateSymbol(symbol)) return false;
                seen.add(code);
                return true;
            });
        } catch (error) {
            // A transient failure must not look like "no markets": re-verify the known candidates instead.
            listError = `The Boom and Crash market list could not be refreshed (${describeError(error)}).`;
        }

        const previous = new Map(snapshot.markets.map(market => [market.symbol, market]));
        const markets: BoomCrashMarket[] = [];
        const unverifiedSymbols: string[] = [];
        const symbols = candidates || [];
        for (let index = 0; index < symbols.length; index += BOOM_CRASH_CONCURRENCY) {
            await Promise.all(
                symbols.slice(index, index + BOOM_CRASH_CONCURRENCY).map(async symbol => {
                    const code = String(symbol.symbol);
                    try {
                        const response = await send<{ contracts_for?: { available?: unknown }; error?: { message?: string } }>({ contracts_for: code });
                        // An error answer is a FAILED question, never "no contracts".
                        if (!Array.isArray(response?.contracts_for?.available)) {
                            throw new Error(response?.error?.message || 'contracts_for unavailable');
                        }
                        const market = buildBoomCrashMarket(symbol, response, Date.now());
                        if (market) markets.push(market);
                    } catch (error) {
                        // Rate limit, timeout or error ≠ "market disappeared": keep the previous answer unchanged.
                        unverifiedSymbols.push(code);
                        const earlier = previous.get(code);
                        if (earlier) markets.push(earlier);
                    }
                })
            );
        }
        markets.sort((a, b) => a.displayName.localeCompare(b.displayName, undefined, { numeric: true }));

        const complete = !listError && unverifiedSymbols.length === 0;
        const now = Date.now();
        const next: BoomCrashDiscoverySnapshot = {
            refreshing: false,
            markets,
            fetchedAt: markets.length ? now : snapshot.fetchedAt,
            completeAt: complete ? now : snapshot.completeAt,
            unverifiedSymbols,
            error: listError || (unverifiedSymbols.length ? `${unverifiedSymbols.length} market(s) could not be re-verified.` : null),
            status: markets.length ? 'ready' : listError || unverifiedSymbols.length ? 'error' : 'empty',
        };
        publish(next);
        return next;
    };

    return {
        getState: () => snapshot,
        subscribe: (listener: (snapshot: BoomCrashDiscoverySnapshot) => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
        /** Runs are coalesced: concurrent callers share one run; triggers closer than the minimum interval are skipped. */
        refresh: (options: { accountKey: string; force?: boolean }): Promise<BoomCrashDiscoverySnapshot> => {
            const key = options.accountKey || '';
            const accountChanged = key !== accountKey;
            if (inFlight) return inFlight;
            if (!options.force && !accountChanged && Date.now() - lastStartedAt < BOOM_CRASH_MIN_REFRESH_INTERVAL_MS) return Promise.resolve(snapshot);
            accountKey = key;
            lastStartedAt = Date.now();
            inFlight = run().finally(() => {
                inFlight = null;
            });
            return inFlight;
        },
    };
}

/** The app-wide discovery instance. It only ever sends the two read-only public calls. */
export const boomCrashDiscovery = createBoomCrashDiscovery(request => api_base.api.send(request));

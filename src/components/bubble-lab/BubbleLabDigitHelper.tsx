// Bubble Lab — Digit Helper section (navigation addendum, immediately AFTER
// Histograms in the established tab order: Trade · Settings · Stats · Alerts
// · Histograms · Digit Helper).
//
// A dedicated Live Digit Distribution view for digits 0–9. The section owns
// TWO of its own controls, mirroring the Trading Lab's editing conventions:
//
//   • MARKET — a selector rendered from the SAME shared market catalog the
//     Trade tab renders (context.marketOptions). It starts on the market the
//     user selected in Bubble Lab and FOLLOWS that selection until the user
//     explicitly picks a market HERE — picking a market inside this section
//     analyzes it WITHOUT ever mutating Bubble Lab's own selection (no
//     setBubbleLabSymbol call anywhere in this file).
//   • TICKS — the analysis window, the Trading Lab's own "Ticks to Analyse"
//     control verbatim: a number input over the same 1–20,000 range with the
//     same local-draft editing convention (draft string, clamped parse,
//     resynced from the authoritative value on blur). It starts on the lab's
//     shared window (context.labAnalysis.tickCount — the lab default is
//     1000) and follows it until the user edits it HERE; the edit applies to
//     this section's distribution only and never writes the lab's storage.
//
// AUTHORITATIVE REFERENCE — ADVANCED OVER & UNDER PRO (reuse, not
// reimplementation): the distribution here IS the Advanced O/U Pro Tool's
// own Live Digit Distribution computation, verbatim:
//
//   • CALCULATION — createMatchesDistribution(digits.slice(-tickCount),
//     tickCount) from the lab's matches-tool-engine: the EXACT snapshot
//     (counts / sampleSize / percentages / revision) the OUP workspace
//     renders, with the exact same percentage convention
//     ((count * 100) / sampleSize, displayed toFixed(1)).
//   • RANKING — the OUP workspace's own distributionRankByDigit computation
//     (sort by percentage descending, ties by digit ascending, ranks 1–10).
//   • LATEST DIGIT — the stream's latestDigit (the same stream field the OUP
//     workspace pins its chevron pointer with), guarded against staleness by
//     the stream itself (reset to null on every market change).
//
// THE MARKET STREAM — a dedicated DigitAnalysisProvider keyed to the
// section's OWN active market (useDigitStream symbolOverride), the identical
// mechanism the Histograms section uses: React context flows through the
// React TREE, so the overlay can never reach the lab page's provider; its
// own provider streams exactly one market and never mixes symbols. The
// provider mounts ONLY while the active market is confirmed eligible, and
// the key re-mounts it on every market change — a switch (from either the
// section's selector or Bubble Lab itself) tears the previous stream down
// with it: no stale data, no mixed symbols, no duplicate subscriptions.
// Presentation-only subscriptions are released with the section; trading
// never waits on this section — opening, closing or navigating away can
// never interrupt a session.
//
// MARKET ELIGIBILITY — Digit Helper works with any market that supports
// Over/Under contracts, determined from the application's established
// contract-capability service (getMarketContractTypes — the SHARED cached
// contracts_for query the lab's own discovery tools use; no second cache is
// created, no duplicate API requests). Markets WITHOUT DIGITOVER +
// DIGITUNDER render a clear unavailable state, prevent the subscription
// entirely (the provider never mounts), and never show stale data from a
// previously selected market: the eligibility check re-runs on every market
// change and the stream state is owned by the keyed provider. The section's
// own selector stays available in every state — picking a supported market
// there is the escape route. A transiently unreachable catalogue renders an
// honest "could not be confirmed" state with a bounded automatic retry — it
// never claims a market is unsupported when the metadata was merely
// unreachable.
//
// NO EXIT CHROME, NO TRADE LOGIC: the established section tabs are the
// navigation; the section renders its distribution plus the two analysis
// controls described above — and nothing else. It owns no trade logic,
// mutates no Bubble Lab selection, writes no lab configuration, and touches
// no execution path.
//
// VISUAL LANGUAGE — the panel's own design language (scoped bl- classes,
// hard-coded panel palette). Circle colors are keyed to RANK so every
// circle is instantly tellable apart: rank 1 (the most appearing digit) is
// GREEN, rank 2 is BLUE, rank 10 (the least appearing) is RED, and every
// rank between carries its own maximally-distinct hue (the ten hues are
// spaced across hue AND lightness so no two can be confused). The Advanced
// O/U Pro functional highlighting keeps its MEANING: the rank chip preserves
// the rank ordering the OUP rank colors encode, and the coral pointer + ring
// preserve the "latest tick" emphasis the OUP --latest treatment encodes.
// Colors are descriptive only — they never imply a prediction or a signal.

import React, { useEffect, useMemo, useState } from 'react';
import {
    DigitAnalysisProvider,
    useDigitAnalysisContext,
} from '@/components/shared_ui/digit-analyzer/digit-analysis-context';
import { getMarketContractTypes } from '@/pages/digit-trading-lab/digit-trading-engine';
import { createMatchesDistribution } from '@/pages/digit-trading-lab/matches-tool-engine';
import type { TBubbleLabContext, TBubbleLabMarketOption } from './bubble-lab-bridge';

// ─── Market eligibility (Over/Under digit contracts) ────────────────────

/** The Deriv contract types the Over/Under paths purchase (digit-trading-engine's own mapping). */
const OVER_UNDER_CONTRACT_TYPES = ['DIGITOVER', 'DIGITUNDER'] as const;

/** Same verdict the lab's Over/Under tooling applies to a market's contracts_for capability. */
export const isOverUnderSupportedMarket = (contractTypes: readonly string[]): boolean =>
    OVER_UNDER_CONTRACT_TYPES.every(type => contractTypes.includes(type));

export type TDigitHelperEligibility =
    /** Contract catalogue query in flight — nothing is rendered as data yet. */
    | 'checking'
    /** DIGITOVER + DIGITUNDER confirmed — the distribution mounts. */
    | 'eligible'
    /** Catalogue reachable, Over/Under contract types absent — clear unavailable state. */
    | 'unsupported'
    /** Catalogue unreachable (transient) — honest state with a bounded automatic retry. */
    | 'unconfirmed';

/** The verdict ATOMIZED with the market it was computed for — a verdict can
 *  never be applied to another market (see useDigitHelperEligibility). */
export type TDigitHelperEligibilityState = {
    symbol: string;
    verdict: TDigitHelperEligibility;
};

/**
 * The eligibility retry cadence — aligned with the engine's own negative-TTL
 * for empty contracts_for results (a transient failure is never remembered
 * forever), so each retry observes a fresh catalogue verdict.
 */
const ELIGIBILITY_RETRY_MS = 15_000;

/**
 * Over/Under eligibility for ONE market, through the application's SHARED
 * cached contract-capability service. Re-runs on every market change; while
 * the verdict is pending nothing downstream mounts (no subscriptions, no
 * stale data). Confirmed-unsupported is final (static broker metadata);
 * unconfirmed retries on a bounded timer for as long as the section lives.
 *
 * The verdict is stored ATOMIZED WITH ITS OWN SYMBOL: React renders the
 * symbol change BEFORE the reset effect runs, so a bare verdict state would
 * let one render describe the NEW market with the OLD market's verdict
 * (mounting the stream for an unconfirmed market). The returned state's
 * symbol closes that window — the consumer gates on
 * `verdict === 'eligible' && state.symbol === activeSymbol`.
 */
export const useDigitHelperEligibility = (symbol: string): TDigitHelperEligibilityState => {
    const [state, setState] = useState<TDigitHelperEligibilityState>({ symbol, verdict: 'checking' });

    useEffect(() => {
        if (!symbol) {
            setState({ symbol, verdict: 'unsupported' });
            return;
        }
        let cancelled = false;
        let retryTimer: number | null = null;

        setState({ symbol, verdict: 'checking' });
        const check = async () => {
            try {
                const contractTypes = await getMarketContractTypes(symbol);
                if (cancelled) return;
                if (isOverUnderSupportedMarket(contractTypes)) {
                    setState({ symbol, verdict: 'eligible' });
                    return;
                }
                if (!contractTypes.length) {
                    // Catalogue unavailable (throttle / transient failure —
                    // the shared service returns [] for both). Never claim
                    // "unsupported" from an absent answer: report honestly
                    // and retry while this section stays open.
                    setState({ symbol, verdict: 'unconfirmed' });
                    retryTimer = window.setTimeout(() => {
                        if (!cancelled) void check();
                    }, ELIGIBILITY_RETRY_MS);
                    return;
                }
                setState({ symbol, verdict: 'unsupported' });
            } catch {
                if (!cancelled) {
                    setState({ symbol, verdict: 'unconfirmed' });
                    retryTimer = window.setTimeout(() => {
                        if (!cancelled) void check();
                    }, ELIGIBILITY_RETRY_MS);
                }
            }
        };

        void check();
        return () => {
            cancelled = true;
            if (retryTimer !== null) window.clearTimeout(retryTimer);
        };
    }, [symbol]);

    return state;
};

// ─── Market catalog presentation ────────────────────────────────────────
// The marketOptions snapshot IS the authoritative Trading Lab catalog (the
// SAME entries the Trade tab renders). The grouping/labeling below is the
// verbatim mirror of the overlay's own presentation helpers — kept local
// because the overlay imports THIS module (importing back would be a
// circular import), so both selects render the catalog identically.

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

// ─── Board — the Advanced O/U Pro Live Digit Distribution, verbatim ─────

/**
 * The Histograms section's own window resolution, shared verbatim: the lab's
 * "Ticks to Analyse" publishes through context.labAnalysis; the lab's own
 * established default applies when it is absent.
 */
const DEFAULT_ANALYSIS_TICKS = 1000;

/**
 * The Trading Lab's own "Ticks to Analyse" bounds, verbatim: the input is a
 * 1 – 20,000 number field and every parsed draft is clamped to exactly that
 * range (digit-trading-lab's own editing convention).
 */
const MIN_ANALYSIS_TICKS = 1;
const MAX_ANALYSIS_TICKS = 20_000;

type TDigitHelperStats = {
    distribution: ReturnType<typeof createMatchesDistribution>;
    /** The OUP workspace's own rank map (1 = most appearing, ties by digit). */
    rankByDigit: Map<number, number>;
};

const useDigitHelperStats = (digits: number[], ticks: number): TDigitHelperStats => {
    const distribution = useMemo(
        // The EXACT Advanced O/U Pro call shape: window slice, then the lab's
        // own snapshot builder (counts / sampleSize / percentages).
        () => createMatchesDistribution(digits.slice(-ticks), ticks),
        [digits, ticks]
    );
    const rankByDigit = useMemo(() => {
        // Verbatim from the OUP workspace's distributionRankByDigit: sort by
        // percentage descending, ties by digit ascending, ranks 1–10.
        const ranks = new Map<number, number>();
        distribution.percentages
            .map((percentage, digit) => ({ digit, percentage }))
            .sort((left, right) => right.percentage - left.percentage || left.digit - right.digit)
            .forEach((item, index) => ranks.set(item.digit, index + 1));
        return ranks;
    }, [distribution]);
    return { distribution, rankByDigit };
};

/** Small muted "sample" caption — the OUP card's `${sampleSize} of ${tickCount} ticks` subtitle. */
const DigitHelperSample: React.FC<{ sampleSize: number; ticks: number }> = ({ sampleSize, ticks }) => (
    <span className='bl-digit-helper__sample'>
        Sample {sampleSize.toLocaleString()} of {ticks.toLocaleString()} ticks
    </span>
);

const DigitHelperBoard: React.FC<{ ticks: number }> = ({ ticks }) => {
    const { digits, latestDigit, isLoading, error } = useDigitAnalysisContext();
    const { distribution, rankByDigit } = useDigitHelperStats(digits, ticks);

    if (error) {
        // The stream owns recovery (watchdog + reconnect listeners); this
        // state is the honest transcript, never a fabricated distribution.
        return <p className='bl-note bl-note--warn'>{error}</p>;
    }
    if (isLoading && digits.length === 0) {
        return <p className='bl-note'>Loading {ticks.toLocaleString()}-tick digit history…</p>;
    }
    if (distribution.sampleSize === 0) {
        return <p className='bl-note'>Waiting for ticks — the distribution starts with the next market tick.</p>;
    }

    return (
        <div className='bl-digit-helper__body'>
            <DigitHelperSample sampleSize={distribution.sampleSize} ticks={ticks} />
            <div className='bl-digit-helper__grid'>
                {distribution.percentages.map((percentage, digit) => {
                    const rank = rankByDigit.get(digit) ?? 10;
                    const isLatest = latestDigit === digit;
                    return (
                        <div
                            key={digit}
                            className='bl-digit-helper__cell'
                            aria-label={`Digit ${digit}: ${percentage.toFixed(1)} percent, rank ${rank}${isLatest ? ', latest' : ''}`}
                        >
                            {isLatest && <span className='bl-digit-helper__pointer' aria-hidden='true' />}
                            <span
                                className={`bl-digit-helper__rank ${rank <= 3 ? 'bl-digit-helper__rank--top' : ''}`}
                            >
                                #{rank}
                            </span>
                            <div
                                className={`bl-digit-helper__circle bl-digit-helper__circle--rank-${rank} ${isLatest ? 'bl-digit-helper__circle--latest' : ''}`}
                            >
                                <span className='bl-digit-helper__digit'>{digit}</span>
                                <span className='bl-digit-helper__percent'>{percentage.toFixed(1)}%</span>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

// ─── Eligibility states (clear, professional, honest) ───────────────────

const DigitHelperUnavailable: React.FC<{ message: string }> = ({ message }) => (
    <div className='bl-digit-helper__unavailable'>
        <p className='bl-card__empty'>{message}</p>
    </div>
);

// ─── Section ────────────────────────────────────────────────────────────

/**
 * The Digit Helper section body. The section owns its own market + ticks
 * analysis controls (both defaulting to — and following — the lab's own
 * state until the user overrides them HERE). The eligibility gate decides
 * whether the market-scoped analysis provider mounts AT ALL — unsupported
 * markets never open a subscription, and the provider is keyed to the
 * active market so a switch tears the previous stream down with it (no
 * stale data, no mixed symbols, no duplicate subscriptions). The selector
 * and the ticks input render in EVERY state: they are the way out of an
 * unsupported market and the way to any other analysis window.
 */
export const BubbleLabDigitHelper: React.FC<{ context: TBubbleLabContext }> = ({ context }) => {
    // The section's own market view: Bubble Lab's selection until the user
    // picks one HERE (pinned — analyzing another market never mutates the
    // lab's own selection).
    const [pinnedSymbol, setPinnedSymbol] = useState<string | null>(null);
    const activeSymbol = pinnedSymbol ?? context.symbol;
    const eligibility = useDigitHelperEligibility(activeSymbol);
    // The verdict applies ONLY to the market it was computed for — the
    // render right after a switch still carries the previous market's
    // 'eligible' state, and this gate keeps the stream from ever mounting
    // for an unconfirmed market (no wasted subscriptions, no stale data).
    const streamConfirmed = eligibility.verdict === 'eligible' && eligibility.symbol === activeSymbol;
    const verdict = eligibility.verdict;

    // The section's own analysis window: the lab's shared "Ticks to Analyse"
    // value (default 1000) until the user edits it HERE — the Trading Lab's
    // own editing convention verbatim (draft string, clamped 1–20,000,
    // resynced on blur). The edit applies to this distribution only.
    const labTicks = context.labAnalysis?.tickCount ?? DEFAULT_ANALYSIS_TICKS;
    const [pinnedTicks, setPinnedTicks] = useState<number | null>(null);
    const ticks = pinnedTicks ?? labTicks;
    const [localTicks, setLocalTicks] = useState(String(ticks));
    useEffect(() => {
        setLocalTicks(String(ticks));
    }, [ticks]);

    const marketGroups = useMemo(() => groupMarketOptions(context.marketOptions), [context.marketOptions]);

    // The display name of the market being analyzed: the lab's own name for
    // the lab's market, the catalog's label for any market picked here.
    const marketName = useMemo(() => {
        if (activeSymbol === context.symbol) return context.symbolName || context.symbol;
        return context.marketOptions.find(option => option.symbol === activeSymbol)?.name || activeSymbol;
    }, [activeSymbol, context.symbol, context.symbolName, context.marketOptions]);

    return (
        <div className='bl-digit-helper'>
            <div className='bl-digit-helper__head'>
                <h3 className='bl-card__title'>Live Digit Distribution</h3>
            </div>
            <div className='bl-digit-helper__meta'>
                <label className='bl-digit-helper__control bl-digit-helper__control--market'>
                    <span className='bl-digit-helper__control-label'>Market</span>
                    <select
                        className='bl-field__input bl-field__input--select bl-digit-helper__market-select'
                        value={activeSymbol}
                        aria-label='Digit Helper market'
                        onChange={event => setPinnedSymbol(event.target.value)}
                    >
                        {context.marketOptions.length === 0 && (
                            <option value={activeSymbol}>{marketName || activeSymbol}</option>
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
                        {context.marketOptions.length > 0 &&
                            !context.marketOptions.some(option => option.symbol === activeSymbol) &&
                            activeSymbol && (
                                <option value={activeSymbol}>{marketName || activeSymbol}</option>
                            )}
                    </select>
                </label>
                <label className='bl-digit-helper__control bl-digit-helper__control--ticks'>
                    <span className='bl-digit-helper__control-label'>Ticks</span>
                    <input
                        type='number'
                        className='bl-field__input bl-digit-helper__ticks-input'
                        value={localTicks}
                        min={MIN_ANALYSIS_TICKS}
                        max={MAX_ANALYSIS_TICKS}
                        aria-label='Ticks to analyse'
                        onChange={event => {
                            // The lab's own editing convention: a free draft
                            // string while typing; every parse clamps to the
                            // same 1–20,000 range the lab's input enforces.
                            const value = event.target.value;
                            setLocalTicks(value);
                            if (value !== '') {
                                const parsed = parseInt(value, 10);
                                if (!isNaN(parsed)) {
                                    setPinnedTicks(
                                        Math.min(MAX_ANALYSIS_TICKS, Math.max(MIN_ANALYSIS_TICKS, parsed))
                                    );
                                }
                            }
                        }}
                        onBlur={() => setLocalTicks(String(ticks))}
                    />
                </label>
            </div>
            {verdict === 'checking' && (
                <p className='bl-note'>Checking Over/Under support for {marketName}…</p>
            )}
            {verdict === 'unsupported' && (
                <DigitHelperUnavailable
                    message={`${marketName} does not support Over/Under contracts, so its live digit distribution is not available. Pick a market that supports Over/Under in the selector above — Bubble Lab's own market selection is never changed.`}
                />
            )}
            {verdict === 'unconfirmed' && (
                <DigitHelperUnavailable
                    message={`Over/Under support for ${marketName} could not be confirmed — the contract catalogue is unreachable right now. The check retries automatically, and the live distribution starts as soon as support is confirmed.`}
                />
            )}
            {streamConfirmed && (
                <DigitAnalysisProvider key={activeSymbol} symbol={activeSymbol}>
                    <DigitHelperBoard ticks={ticks} />
                </DigitAnalysisProvider>
            )}
        </div>
    );
};

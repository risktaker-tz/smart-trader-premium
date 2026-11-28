// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER & UNDER AUTOMATION WORKSPACE (UI)
//
// Card composition of the "Over & Under Automation" tool (the lab entry
// directly below the original Over/Under contract). Every card is its own
// movable card (SortableCard via the wrapCard slot mechanism) and every
// control binds to the tool's isolated `ouAutomation*` config namespace —
// the original Over/Under tool, its monitor and every other module keep
// their own state untouched.
//
// REFERENCE PARITY (master prompt — the original Over/Under tool is the
// source of truth for every visual below):
//   main              — Over/Under signal side + Both toggle + the
//                       per-side purchase predictions (Over 3 / Under 6
//                       defaults, editable — a single authoritative state
//                       per side shared with the histogram panels).
//   digit_distribution— Live Digit Distribution rendered in the ORIGINAL
//                       tool's exact `digit-cycle` visual language: the
//                       ten circular digit indicators in two rows (0–4 /
//                       5–9) with live percentages, rank colouring
//                       (max/second/third/min/secondMin), the latest-tick
//                       arrow and the divider. ONLY the two auxiliary
//                       combined-metric boxes ("Consistently Gaining" /
//                       "Maintaining Distribution") are omitted. Truthful
//                       waiting states — never a permanent generic
//                       "Waiting for data" when the original receives
//                       ticks. BOTH mode renders TWO independently
//                       updated sections — "Over — Live Digit
//                       Distribution" on the Over-assigned market and
//                       "Under — Live Digit Distribution" on the
//                       Under-assigned market — each tagged with its real
//                       market name and a truthful status.
//   histogram         — Panels in the original histogram design language,
//                       with prediction, signal data, and sampling controls:
//                         • Major selectors update the actual trade and signal barriers.
//                         • Confirmation selectors are for visual inspection.
//                         • DEFAULT(30, hidden)/CUSTOM(200 seed) sampling
//                           window PER PANEL — the panel's bars always
//                           come from its OWN window over ITS OWN market's
//                           real tick digits ("Default ticks sampled" —
//                           never a default count).
//                       Single-side mode: Major + Confirmation. Both
//                       mode: "Over — Major Histogram" and "Under —
//                       Major Histogram", each with its OWN market tag
//                       and its OWN market's live data.
//                       THE ENTRY SIGNAL'S COMPARISON IS ALWAYS INTRA-
//                       HISTOGRAM: the Over signal compares the Over
//                       Major's internal Over-series against ITS OWN
//                       paired Under-series (same market, same window);
//                       the Under signal mirrors it inside the Under
//                       Major. The Confirmation Histogram is visual
//                       inspection only and never a comparison source —
//                       the panels surface the authoritative pairing in
//                       a compact signal-identity line.
//   automation        — the strategy control + live debug surface
//                       (collapsed by default, directly below the
//                       histogram and above Start/Stop), with per-side
//                       signal rows that name the exact intra-panel
//                       pairing and market they evaluate.
//   start_stop / trade_settings / auto_market_monitor are rendered by the
//   lab around this workspace (TradingPanel 'start-control' fragment and
//   the reused Auto Market Monitor card fed by the tool's scanner).
// ═══════════════════════════════════════════════════════════════════════

import React, { useLayoutEffect, useMemo } from 'react';
import classNames from 'classnames';
import Text from '@/components/shared_ui/text';
import ToggleSwitch from '@/components/shared_ui/toggle-switch/toggle-switch';
import { buildDigitStats } from '@/utils/digit-stats';
import { HISTOGRAM_WINDOW_MIN } from '@/utils/trading-lab-histogram-defaults';
import CollapsibleCard from './collapsible-card';
import type { ContractTypeConfig } from './digit-trading-engine';
import {
    BarrierSelect,
    buildOverUnderBars,
    DistributionHistogram,
    HistogramWindowControl,
    useHistogramWindowPreference,
} from './distribution-histogram-card';
import { HintsBehindQuestion, NumberField, QuestionHint } from './form-fields';
import {
    clampOuaOverBarrier,
    clampOuaUnderBarrier,
    computeOuaWindowedCounts,
    getOuaTradePredictionPercent,
    describeOuaPhase,
    describeOuaStrategy,
    normalizeOuaHistogramOption,
    OUA_EQUALITY_TOLERANCE_MAX,
    OUA_EQUALITY_TOLERANCE_MIN,
    OUA_LIVE_TICK_MAX_AGE_MS,
    OUA_THRESHOLD_MAX,
    OUA_THRESHOLD_MIN,
    OuaDistributionSnapshot,
    OuaHistogramOption,
    OuaScannerResult,
    OuaSide,
    OuaSignalStatus,
    resolveOuaPanelWindow,
} from './over-under-automation-engine';
import '../analysis-tool/tabs/tick-analyser/components/last-10-digits.scss';

export type OuaSideRuntime = {
    enabled: boolean;
    marketSymbol: string | null;
    marketDisplayName: string | null;
    /** The side's assigned market stopped qualifying — watch-only. */
    watchOnly: boolean;
    lastTickAt: number | null;
    /** The lane's next stake (per-(side, market) money management). */
    nextStake: number | null;
};

export type OuaAutomationRuntime = {
    running: boolean;
    switching: boolean;
    inFlight: boolean;
    waitingSettlement: boolean;
    lastReason: string | null;
    configError: string | null;
    sides: { over: OuaSideRuntime; under: OuaSideRuntime };
};

export type OuaActiveSelection = {
    symbol: string;
    displayName: string;
    snapshot: OuaDistributionSnapshot;
    stale?: boolean;
    lastDigit: number | null;
    recentDigits: number[];
    /** THIS market's real tick digits (up to the panel-buffer depth) —
     * every histogram panel computes its own Default/Custom window from
     * it. Never another market's digits. */
    digits: number[];
} | null;

export type OuaActiveSelections = {
    over: OuaActiveSelection;
    under: OuaActiveSelection;
};

const OU_OVER_BAR_COLOR = '#818cf8';
const OU_UNDER_BAR_COLOR = '#f59e0b';
const OU_CONFIRMATION_COLOR = '#34d399';

const ouaAccentFor = (side: OuaSide) => (side === 'over' ? OU_OVER_BAR_COLOR : OU_UNDER_BAR_COLOR);
const ouaSideName = (side: OuaSide) => (side === 'over' ? 'Over' : 'Under');

// A feed is "Stale" when no live tick of the assigned market arrived for
// this long (the scanner's own watchdog recovers the subscription; this
// is the truthful display status in the meantime).
const OUA_STALE_TICK_MS = OUA_LIVE_TICK_MAX_AGE_MS;

// ───────────── Live Digit Distribution (original digit-cycle parity) ─────────────

const UPPER_DIGITS = [0, 1, 2, 3, 4] as const;
const LOWER_DIGITS = [5, 6, 7, 8, 9] as const;

/** One circular digit indicator — the original `digit-cycle__cell` markup
 * (rank colouring + live percentage + latest-tick arrow), unchanged. */
const OuaDigitCell = ({
    digit,
    percentage,
    isActive,
    rankLabel,
}: {
    digit: number;
    percentage: number;
    isActive: boolean;
    rankLabel?: string;
}) => {
    const rankClass =
        rankLabel === 'max'
            ? 'digit-cycle__cell--max'
            : rankLabel === 'second'
              ? 'digit-cycle__cell--second'
              : rankLabel === 'third'
                ? 'digit-cycle__cell--third'
                : rankLabel === 'min'
                  ? 'digit-cycle__cell--min'
                  : rankLabel === 'secondMin'
                    ? 'digit-cycle__cell--second-min'
                    : '';
    return (
        <div className={`digit-cycle__cell ${rankClass} ${isActive ? 'digit-cycle__cell--active' : ''}`}>
            <span className='digit-cycle__digit'>{digit}</span>
            <span className='digit-cycle__percent'>{percentage.toFixed(1)}%</span>
            {isActive && <div className='digit-cycle__arrow' />}
        </div>
    );
};

const OuaDigitRow = ({
    digits,
    statsMap,
    latestDigit,
}: {
    digits: readonly number[];
    statsMap: Map<number, { percentage: number; rankLabel?: string }>;
    latestDigit: number | null;
}) => (
    <div className='digit-cycle__row'>
        {digits.map(digit => {
            const stat = statsMap.get(digit);
            return (
                <OuaDigitCell
                    key={digit}
                    digit={digit}
                    percentage={stat?.percentage ?? 0}
                    isActive={latestDigit === digit}
                    rankLabel={stat?.rankLabel}
                />
            );
        })}
    </div>
);

/** One market-specific Live Digit Distribution wheel — the ORIGINAL
 * Over/Under wheel markup (two rows of five circular digit indicators
 * 0–9, live percentages, rank colouring, latest-tick arrow, divider)
 * computed from the side's market snapshot. The section's head strip
 * (side + market + status) carries the title, so no inner header is
 * repeated. Only the two auxiliary insight boxes are intentionally
 * absent. `statusText` is the TRUTHFUL reason while no sample exists
 * (loading, scanner off, disconnected, waiting) — never a fabricated
 * dataset. */
const OuaDigitCycle = ({
    snapshot,
    lastDigit,
    statusText,
}: {
    snapshot: OuaDistributionSnapshot | null;
    lastDigit: number | null;
    statusText: string;
}) => {
    const statsMap = useMemo(() => {
        if (!snapshot || snapshot.sampleSize <= 0 || snapshot.counts.length !== 10) {
            return new Map<number, { percentage: number; rankLabel?: string }>();
        }
        const rankedStats = buildDigitStats(snapshot.counts, snapshot.sampleSize);
        const map = new Map<number, { percentage: number; rankLabel?: string }>();
        rankedStats.forEach(stat => {
            map.set(stat.digit, { percentage: stat.percentage, rankLabel: stat.rankLabel });
        });
        return map;
    }, [snapshot]);

    if (!snapshot || snapshot.sampleSize <= 0) {
        return (
            <div className='digit-cycle'>
                <div className='digit-cycle__loading'>
                    <Text size='xs' color='less-prominent'>
                        {statusText}
                    </Text>
                </div>
            </div>
        );
    }
    return (
        <div className='digit-cycle'>
            <div className='digit-cycle__wheel'>
                <OuaDigitRow digits={UPPER_DIGITS} statsMap={statsMap} latestDigit={lastDigit} />
                <div className='digit-cycle__divider' />
                <OuaDigitRow digits={LOWER_DIGITS} statsMap={statsMap} latestDigit={lastDigit} />
            </div>
        </div>
    );
};

// ───────────── Live Digit Distribution sections (mode-dependent) ─────────────

export type OuaDigitSectionStatusTone = 'ok' | 'warn' | 'info' | 'error';

export type OuaDigitSectionData = {
    side: OuaSide;
    snapshot: OuaDistributionSnapshot | null;
    lastDigit: number | null;
    marketTag: string | null;
    statusText: string;
    statusTone: OuaDigitSectionStatusTone;
    /** Truthful waiting text while the wheel has no sample. */
    waitingText: string;
};

/** ONE market-specific Live Digit Distribution section: a head strip
 * (side, assigned REAL market name, truthful status) above the original
 * wheel. Both mode renders two of these — never a mixed dataset. */
const OuaDigitSection = ({ section }: { section: OuaDigitSectionData }) => (
    <div className='dtl__oua-digit-section'>
        <div className='dtl__oua-digit-section-head'>
            <span className='dtl__oua-digit-section-side' style={{ color: ouaAccentFor(section.side) }}>
                {`${ouaSideName(section.side)} — Live Digit Distribution`}
            </span>
            {section.marketTag && (
                <span className='dtl__oua-market-tag' title={section.marketTag}>
                    {section.marketTag}
                </span>
            )}
            <span className={classNames('dtl__oua-digit-status', `dtl__oua-digit-status--${section.statusTone}`)}>
                {section.statusText}
            </span>
        </div>
        <OuaDigitCycle snapshot={section.snapshot} lastDigit={section.lastDigit} statusText={section.waitingText} />
    </div>
);

const OuaDigitSections = ({ sections }: { sections: OuaDigitSectionData[] }) => (
    <div className={classNames('dtl__oua-digit-sections', { 'dtl__oua-digit-sections--dual': sections.length === 2 })}>
        {sections.map(section => (
            <OuaDigitSection key={section.side} section={section} />
        ))}
    </div>
);

// ───────────── Histogram panels (original design language) ─────────────

/** One fully functional histogram panel in the original section markup.
 * The AUTHORITATIVE strategy controls (Trade prediction + Analysis data,
 * majors only) keep their existing one-source-of-truth bindings; the
 * Display prediction / Displayed data selectors are INDEPENDENT visual
 * inspection controls with the full 18-option catalog and never affect
 * the signal; the DEFAULT/CUSTOM sampling window is per panel and the
 * bars are always computed from THIS panel's assigned market's digits. */
const OuaHistogramPanel = ({
    roleLabel,
    roleBadge,
    badgeTone,
    side,
    tradePrediction,
    showTradePredictionShadow = false,
    displayPrediction,
    displayedData,
    onDisplayPredictionChange,
    onDisplayedDataChange,
    windowMode,
    windowTicks,
    onWindowModeChange,
    onWindowTicksChange,
    effectiveWindow,
    selection,
    marketTag,
    marketStatus,
    editable,
    signalIdentity,
}: {
    roleLabel: string;
    roleBadge: string;
    badgeTone: 'major' | 'confirmation';
    side: OuaSide;
    tradePrediction?: number;
    showTradePredictionShadow?: boolean;
    /** Visual inspection selectors — full 18-option catalog each. */
    displayPrediction: OuaHistogramOption;
    displayedData: OuaHistogramOption;
    onDisplayPredictionChange: (option: OuaHistogramOption) => void;
    onDisplayedDataChange: (option: OuaHistogramOption) => void;
    /** Per-panel DEFAULT(hidden 30)/CUSTOM sampling window. */
    windowMode: 'default' | 'custom';
    windowTicks?: number;
    onWindowModeChange: (mode: 'default' | 'custom') => void;
    onWindowTicksChange: (ticks: number) => void;
    effectiveWindow: number;
    selection: OuaActiveSelection;
    marketTag: string | null;
    marketStatus: 'live' | 'warming' | 'watch-only' | 'stale' | 'preview' | 'none';
    editable: boolean;
    /** Compact truthful identity of the entry signal this panel's Major
     * evaluates (the intra-histogram pairing + the shared analysis
     * sample) — visible even when the visual selectors diverge. */
    signalIdentity?: string;
}) => {
    const accent = ouaAccentFor(side);
    // The panel's OWN window over ITS OWN market's real digits — never
    // the qualification snapshot of another window or market.
    const windowed = useMemo(
        () => (selection?.digits?.length ? computeOuaWindowedCounts(selection.digits, effectiveWindow) : null),
        [selection?.digits, effectiveWindow]
    );
    const tradePredictionPercent = showTradePredictionShadow && tradePrediction !== undefined && windowed
        ? getOuaTradePredictionPercent(side, tradePrediction, windowed.counts, windowed.sampleSize)
        : null;
    const tradePredictionLabel = `Trade prediction ${ouaSideName(side)} ${tradePrediction}`;
    const bars = windowed ? buildOverUnderBars(windowed.counts, displayedData.barrier) : null;
    const sampled = windowed?.sampleSize ?? 0;
    const sampleText =
        windowMode === 'default'
            ? sampled >= effectiveWindow ? 'Default ticks sampled' : 'Loading Default sample'
            : sampled >= effectiveWindow
              ? `${effectiveWindow} ticks sampled`
              : `Loading custom sample — ${sampled} of ${effectiveWindow}`;
    const statusText =
        marketStatus === 'preview'
            ? 'MARKET PREVIEW'
            : marketStatus === 'live'
            ? 'LIVE'
            : marketStatus === 'warming'
              ? 'WARMING UP'
                : marketStatus === 'stale'
                  ? 'STALE'
                  : marketStatus === 'watch-only'
                ? 'WATCH-ONLY'
                : 'NO MARKET';
    const emptyText = !selection
        ? 'No market assigned yet — the scanner will arm one.'
        : windowMode === 'default'
          ? 'Loading Default sample…'
          : `Loading custom sample — 0 of ${effectiveWindow}`;
    return (
        <div
            className={classNames(
                'dtl__histogram-dual-section',
                'dtl__histogram-dual-section--major',
                'dtl__oua-panel',
                {
                    'dtl__oua-panel--confirmation': badgeTone === 'confirmation',
                    'dtl__oua-side--disabled': !editable,
                }
            )}
            style={badgeTone === 'major' ? { borderColor: accent, background: `${accent}14` } : undefined}
        >
            <div className='dtl__histogram-section-title'>
                <span className='dtl__oua-panel-role' style={{ color: accent }}>
                    {roleLabel}
                </span>
                <span
                    className={classNames(
                        'dtl__histogram-role-badge',
                        badgeTone === 'major' ? 'dtl__histogram-role-badge--major' : 'dtl__oua-role-badge--confirmation'
                    )}
                    style={
                        badgeTone === 'major'
                            ? { color: accent, borderColor: `${accent}66`, background: `${accent}1a` }
                            : {
                                  color: OU_CONFIRMATION_COLOR,
                                  borderColor: `${OU_CONFIRMATION_COLOR}66`,
                                  background: `${OU_CONFIRMATION_COLOR}1a`,
                              }
                    }
                >
                    {roleBadge}
                </span>
            </div>
            <div className='dtl__oua-panel-prediction'>
                <span className='dtl__oua-panel-predicting' style={{ color: accent }}>
                    {`Predicting ${displayPrediction.direction === 'over' ? 'Over' : 'Under'} ${displayPrediction.barrier}`}
                </span>
                <span className='dtl__oua-panel-sep' aria-hidden='true'>
                    |
                </span>
                <span className='dtl__oua-panel-dataline'>
                    {`Analyzing ${displayedData.direction === 'over' ? 'Over' : 'Under'} ${displayedData.barrier} data`}
                </span>
                {marketTag && (
                    <>
                        <span className='dtl__oua-panel-sep' aria-hidden='true'>
                            |
                        </span>
                        <span className='dtl__oua-market-tag' title={marketTag}>{`Market: ${marketTag}`}</span>
                    </>
                )}
            </div>
            {signalIdentity && (
                <div
                    className='dtl__oua-signal-identity'
                    title='The entry signal this panel evaluates — always inside this Major Histogram section (same market, same analysis window).'
                >
                    {signalIdentity}
                </div>
            )}
            <div className='dtl__oua-histogram-controls'>
                <span className='dtl__oua-control'>
                    <span className='dtl__oua-control-label'>Display prediction</span>
                    <BarrierSelect
                        value={displayPrediction}
                        onChange={onDisplayPredictionChange}
                        wrapClassName='dtl__histogram-major-select-wrap'
                        selectClassName='dtl__histogram-major-select'
                        chevronClassName='dtl__histogram-major-select-chevron'
                        ariaLabel={`${roleLabel} display prediction${badgeTone === 'confirmation' ? ' (visual inspection only)' : ''}`}
                        directions={badgeTone === 'major' ? [side] : undefined}
                    />
                </span>
                <span className='dtl__oua-control'>
                    <span className='dtl__oua-control-label'>Displayed data</span>
                    <BarrierSelect
                        value={displayedData}
                        onChange={onDisplayedDataChange}
                        wrapClassName='dtl__histogram-major-select-wrap'
                        selectClassName='dtl__histogram-major-select'
                        chevronClassName='dtl__histogram-major-select-chevron'
                        ariaLabel={`${roleLabel} displayed data series${badgeTone === 'confirmation' ? ' (visual inspection only)' : ''}`}
                        directions={badgeTone === 'major' ? [side] : undefined}
                    />
                </span>
                <HistogramWindowControl
                    mode={windowMode}
                    customTicks={windowTicks}
                    min={HISTOGRAM_WINDOW_MIN}
                    onModeChange={onWindowModeChange}
                    onCustomTicksChange={onWindowTicksChange}
                    selectAriaLabel={`${roleLabel} sampling window mode`}
                    inputAriaLabel={`${roleLabel} custom sampling ticks`}
                />
            </div>
            {bars ? (
                <DistributionHistogram
                    bars={bars.bars}
                    shadow={tradePredictionPercent === null ? undefined : {
                        afterColumn: side === 'over' ? 0 : 1,
                        percentage: tradePredictionPercent,
                        label: `${tradePredictionLabel}: ${tradePredictionPercent.toFixed(1)} percent`,
                    }}
                    chartLabel={`${roleLabel} ${displayedData.direction === 'over' ? 'Over' : 'Under'} ${displayedData.barrier} over versus under versus equal distribution histogram`}
                />
            ) : (
                <div className='dtl__empty'>
                    <Text size='xs' color='less-prominent'>
                        {emptyText}
                    </Text>
                </div>
            )}
            <div className='dtl__oua-panel-meta'>
                <span>{sampleText}</span>
                <span
                    className={classNames('dtl__oua-panel-status', {
                        'dtl__oua-panel-status--live': marketStatus === 'live',
                        'dtl__oua-panel-status--watch': marketStatus === 'watch-only',
                    })}
                >
                    {statusText}
                </span>
            </div>
        </div>
    );
};

/** Per-side signal status row for the Automation card — names the EXACT
 * intra-histogram pairing and market the engine evaluates (the Over
 * signal compares the Over Major's internal Over-series vs ITS OWN paired
 * Under-series on the Over market; the Under signal mirrors it inside the
 * Under Major). */
const OuaSignalRow = ({
    side,
    status,
    enabled,
    pairingLabel,
    marketLabel,
    nearTolerance,
}: {
    side: OuaSide;
    status: OuaSignalStatus | null;
    enabled: boolean;
    pairingLabel: string;
    marketLabel: string | null;
    nearTolerance: number;
}) => (
    <div className={classNames('dtl__oua-signal-row', { 'dtl__oua-signal-row--disabled': !enabled })}>
        <span className='dtl__oua-signal-side'>{side === 'under' ? 'Under' : 'Over'}</span>
        <span className='dtl__oua-signal-phase'>
            {status?.relation === 'below' && status.primaryPercent !== null && status.oppositePercent !== null
                && status.oppositePercent - status.primaryPercent <= nearTolerance
                ? 'Near equality'
                : status ? describeOuaPhase(status.phase) : 'Not monitored'}
        </span>
        <span className='dtl__oua-signal-values'>
            {status?.primaryPercent !== null && status?.primaryPercent !== undefined
                ? `${status.primaryPercent.toFixed(2)}%`
                : '–'}
            {' vs '}
            {status?.oppositePercent !== null && status?.oppositePercent !== undefined
                ? `${status.oppositePercent.toFixed(2)}%`
                : '–'}
        </span>
        <span
            className='dtl__oua-signal-pairing'
            title='The two series compared INSIDE this side Major Histogram — same market, same analysis window.'
        >
            {`${pairingLabel}${marketLabel ? ` · ${marketLabel}` : ''}`}
        </span>
        {status && status.declines > 0 && (
            <span className='dtl__oua-signal-declines'>{`Retest declines: ${status.declines}`}</span>
        )}
        <span className='dtl__oua-signal-reason'>
            {status?.reason ??
                (enabled ? 'Waiting for the scanner' : 'Side disabled — enable Both or select this side')}
        </span>
    </div>
);

const OUA_PANEL_STORAGE_PREFIX = 'digit_trading_lab_oua_histogram.';

export const OverUnderAutomationWorkspace = ({
    config,
    onConfigChange,
    onMajorWindowsChange,
    tickCount,
    activeSelections,
    marketPreview = null,
    signalStatus,
    runtime,
    scannerResults,
    scannerStatus,
    disconnected,
    isRunning,
    wrapCard,
}: {
    config: ContractTypeConfig;
    onConfigChange: (patch: Partial<ContractTypeConfig>) => void;
    onMajorWindowsChange?: (windows: Record<OuaSide, number>) => void;
    tickCount: number;
    activeSelections: OuaActiveSelections;
    marketPreview?: OuaActiveSelection;
    signalStatus: { over: OuaSignalStatus | null; under: OuaSignalStatus | null };
    runtime: OuaAutomationRuntime;
    scannerResults: OuaScannerResult[];
    scannerStatus: 'idle' | 'loading' | 'scanning';
    disconnected: boolean;
    isRunning: boolean;
    wrapCard?: (node: React.ReactNode, slot: string) => React.ReactNode;
}) => {
    const wrap = (node: React.ReactNode, slot: string) => (wrapCard ? wrapCard(node, slot) : node);
    const bothEnabled = config.ouAutomationBothEnabled;
    const singleSide: OuaSide = config.prediction === 'under' ? 'under' : 'over';

    // Single authoritative per-side purchase predictions (the tool's own
    // namespace — defaults Over 3 / Under 6, always editable here and on
    // the histogram panels; the original Over/Under tool's Barrier
    // controls are never touched).
    const overPurchaseBarrier = clampOuaOverBarrier(config.ouAutomationOverPrediction);
    const underPurchaseBarrier = clampOuaUnderBarrier(config.ouAutomationUnderPrediction);
    const overDataBarrier = clampOuaOverBarrier(config.ouAutomationOverDataBarrier);
    const underDataBarrier = clampOuaUnderBarrier(config.ouAutomationUnderDataBarrier);

    const requiredSampleSize = Math.max(1, Math.round(tickCount));
    const strategyHint = describeOuaStrategy({
        bothEnabled,
        overPrediction: overPurchaseBarrier,
        underPrediction: underPurchaseBarrier,
        overDataBarrier,
        underDataBarrier,
        threshold: config.ouAutomationThreshold,
        tolerancePercent: config.ouAutomationEqualityTolerance,
        singleSide,
    });

    // ── Panel wiring (mode-dependent — master prompt §3 mapping table) ──
    // The selected market's chart feed is only a display preview until a lane is assigned.
    const preview = !disconnected && scannerStatus !== 'idle' ? marketPreview : null;
    const overSelection = activeSelections.over ?? preview;
    const underSelection = activeSelections.under ?? preview;
    const activeSideSelection = singleSide === 'over' ? overSelection : underSelection;

    // ── Per-panel visual inspection settings (untouched → follow the
    // mode defaults; customized → never overwritten by prediction edits).
    const panelSettings = config.ouAutomationPanelSettings;
    const tradeBarrierOf = (side: OuaSide) => (side === 'over' ? overPurchaseBarrier : underPurchaseBarrier);
    const analysisBarrierOf = (side: OuaSide) => (side === 'over' ? overDataBarrier : underDataBarrier);
    const majorPanelControls = (side: OuaSide) => ({
        displayPrediction: { direction: side, barrier: tradeBarrierOf(side) },
        displayedData: { direction: side, barrier: analysisBarrierOf(side) },
        onDisplayPredictionChange: ({ barrier }: OuaHistogramOption) =>
            onConfigChange(side === 'over'
                ? { ouAutomationOverPrediction: clampOuaOverBarrier(barrier) }
                : { ouAutomationUnderPrediction: clampOuaUnderBarrier(barrier) }),
        onDisplayedDataChange: ({ barrier }: OuaHistogramOption) =>
            onConfigChange(side === 'over'
                ? { ouAutomationOverDataBarrier: clampOuaOverBarrier(barrier) }
                : { ouAutomationUnderDataBarrier: clampOuaUnderBarrier(barrier) }),
    });
    const confirmationControls = (side: OuaSide) => {
        const settings = panelSettings.confirmation;
        const defaultOption = { direction: side, barrier: tradeBarrierOf(side) };
        const setOption = (field: 'displayPrediction' | 'displayedData', option: OuaHistogramOption) => {
            const validated = normalizeOuaHistogramOption(option);
            if (!validated) return;
            onConfigChange({
                ouAutomationPanelSettings: {
                    ...panelSettings,
                    confirmation: { ...settings, [field]: validated },
                },
            });
        };
        return {
            displayPrediction: settings.displayPrediction ?? defaultOption,
            displayedData: settings.displayedData ?? defaultOption,
            onDisplayPredictionChange: (option: OuaHistogramOption) => setOption('displayPrediction', option),
            onDisplayedDataChange: (option: OuaHistogramOption) => setOption('displayedData', option),
        };
    };

    // ── Per-panel sampling windows (DEFAULT = the hidden 30-tick panel
    // window; CUSTOM = the user's own quantity, seeded 200 on first
    // switch — the original sections' exact preference mechanics,
    // persisted per panel). Major sampling drives that side's signal;
    // Confirmation sampling is inspection-only.
    const singleMajorWindow = useHistogramWindowPreference(
        `${OUA_PANEL_STORAGE_PREFIX}single_major.window`,
        HISTOGRAM_WINDOW_MIN
    );
    const confirmationWindow = useHistogramWindowPreference(
        `${OUA_PANEL_STORAGE_PREFIX}confirmation.window`,
        HISTOGRAM_WINDOW_MIN
    );
    const overMajorWindow = useHistogramWindowPreference(
        `${OUA_PANEL_STORAGE_PREFIX}over_major.window`,
        HISTOGRAM_WINDOW_MIN
    );
    const underMajorWindow = useHistogramWindowPreference(
        `${OUA_PANEL_STORAGE_PREFIX}under_major.window`,
        HISTOGRAM_WINDOW_MIN
    );
    const signalOverWindow = bothEnabled ? overMajorWindow.preference : singleMajorWindow.preference;
    const signalUnderWindow = bothEnabled ? underMajorWindow.preference : singleMajorWindow.preference;
    const overSignalTicks = resolveOuaPanelWindow(signalOverWindow.mode, signalOverWindow.ticks);
    const underSignalTicks = resolveOuaPanelWindow(signalUnderWindow.mode, signalUnderWindow.ticks);
    useLayoutEffect(() => {
        onMajorWindowsChange?.({ over: overSignalTicks, under: underSignalTicks });
    }, [onMajorWindowsChange, overSignalTicks, underSignalTicks]);

    const panelMarketStatus = (
        selection: OuaActiveSelection,
        watchOnly: boolean
    ): 'live' | 'warming' | 'watch-only' | 'stale' | 'preview' | 'none' => {
        if (!selection) return 'none';
        if (selection === preview) return 'preview';
        if (selection.stale || disconnected) return 'stale';
        if (watchOnly) return 'watch-only';
        return selection.snapshot.ready ? 'live' : 'warming';
    };

    // ── Per-side digit-distribution status (truthful, never decorative).
    const sideResult = (side: OuaSide): OuaScannerResult | null => {
        const symbol = runtime.sides[side].marketSymbol;
        return symbol ? (scannerResults.find(result => result.symbol === symbol) ?? null) : null;
    };
    const sideDigitStatus = (side: OuaSide): { statusText: string; statusTone: OuaDigitSectionStatusTone } => {
        const selection = side === 'over' ? overSelection : underSelection;
        if (disconnected) return { statusText: 'Disconnected', statusTone: 'error' };
        if (scannerStatus === 'idle') return { statusText: 'Scanner off', statusTone: 'info' };
        if (!selection) return { statusText: scannerStatus === 'loading' ? 'Loading' : 'Scanning', statusTone: 'info' };
        if (selection === preview) return { statusText: 'Market preview · scanning', statusTone: 'info' };
        const lastTickAt = runtime.sides[side].lastTickAt;
        if (selection.stale || (lastTickAt !== null && Date.now() - lastTickAt > OUA_STALE_TICK_MS)) {
            return { statusText: 'Stale', statusTone: 'warn' };
        }
        if (runtime.sides[side].watchOnly) return { statusText: 'Watching', statusTone: 'warn' };
        if (!selection.snapshot.ready) return { statusText: 'Loading', statusTone: 'info' };
        return { statusText: 'Qualified', statusTone: 'ok' };
    };
    const digitSectionOf = (side: OuaSide): OuaDigitSectionData => {
        const selection = side === 'over' ? overSelection : underSelection;
        const { statusText, statusTone } = sideDigitStatus(side);
        return {
            side,
            snapshot: selection?.snapshot ?? null,
            lastDigit: selection?.lastDigit ?? null,
            marketTag: selection?.displayName ?? null,
            statusText,
            statusTone,
            waitingText: disconnected
                ? 'Disconnected — waiting for the connection to recover…'
                : scannerStatus === 'idle'
                  ? 'Scanner off — turn on Scan Eligible Markets to stream a market.'
                  : scannerStatus === 'loading'
                    ? 'Loading market histories…'
                    : 'Waiting for the scanner to arm a market…',
        };
    };
    const digitSections = bothEnabled
        ? [digitSectionOf('over'), digitSectionOf('under')]
        : [digitSectionOf(singleSide)];

    const distributionSubtitle = bothEnabled
        ? `Over: ${overSelection?.displayName ?? 'no market'} · Under: ${underSelection?.displayName ?? 'no market'}`
        : activeSideSelection
          ? // The qualification window keeps its pre-existing sample
            // count — a default-mode sample summary never reveals the
            // literal count (the established "Default ticks sampled"
            // wording, MD §3.2).
            activeSideSelection.snapshot.sampleSize >= requiredSampleSize
              ? `${activeSideSelection.displayName} · Default ticks sampled`
              : `${activeSideSelection.displayName} · Loading default sample…`
          : 'No active market yet';

    const scannerSubtitle =
        scannerStatus === 'loading'
            ? 'Loading market histories'
            : scannerStatus === 'scanning'
              ? `${scannerResults.filter(result => result.qualifies).length} eligible of ${scannerResults.length} scanned`
              : 'Scanner off';

    // The authoritative intra-histogram pairing each side's signal
    // evaluates (inside ITS OWN Major section — same market, same
    // analysis window; the other side's Major never participates).
    const overSignalIdentity = `Signal compares Over ${overDataBarrier} vs Under ${underDataBarrier} · analysis sample`;
    const underSignalIdentity = `Signal compares Under ${underDataBarrier} vs Over ${overDataBarrier} · analysis sample`;

    return (
        <HintsBehindQuestion>
            {wrap(
                <CollapsibleCard
                    title='Over/Under Automation Trading'
                    subtitle={
                        bothEnabled
                            ? 'Both sides — buy Over & Under independently'
                            : `Single side — hunting ${singleSide === 'over' ? 'Over' : 'Under'} signals`
                    }
                    className='dtl__oua-primary'
                >
                    <div className='dtl__config'>
                        <div className='dtl__config-field'>
                            <Text size='xs' color='less-prominent'>
                                Signal Side
                            </Text>
                            <div className='dtl__prediction-group'>
                                <button
                                    type='button'
                                    className={classNames('dtl__prediction-btn', {
                                        'dtl__prediction-btn--active': !bothEnabled && singleSide === 'over',
                                        'dtl__prediction-btn--locked': bothEnabled,
                                    })}
                                    style={
                                        !bothEnabled && singleSide === 'over'
                                            ? { borderColor: '#818cf8', backgroundColor: '#818cf822', color: '#818cf8' }
                                            : undefined
                                    }
                                    disabled={bothEnabled || isRunning}
                                    aria-disabled={bothEnabled || isRunning}
                                    title={
                                        bothEnabled
                                            ? 'Both is ON — each side keeps its own market and signal. Turn Both off to hunt a single side.'
                                            : undefined
                                    }
                                    onClick={() => onConfigChange({ prediction: 'over' })}
                                >
                                    Over
                                </button>
                                <button
                                    type='button'
                                    className={classNames('dtl__prediction-btn', {
                                        'dtl__prediction-btn--active': !bothEnabled && singleSide === 'under',
                                        'dtl__prediction-btn--locked': bothEnabled,
                                    })}
                                    style={
                                        !bothEnabled && singleSide === 'under'
                                            ? { borderColor: '#f59e0b', backgroundColor: '#f59e0b22', color: '#f59e0b' }
                                            : undefined
                                    }
                                    disabled={bothEnabled || isRunning}
                                    aria-disabled={bothEnabled || isRunning}
                                    title={
                                        bothEnabled
                                            ? 'Both is ON — each side keeps its own market and signal. Turn Both off to hunt a single side.'
                                            : undefined
                                    }
                                    onClick={() => onConfigChange({ prediction: 'under' })}
                                >
                                    Under
                                </button>
                            </div>
                            {bothEnabled && (
                                <Text size='xxs' color='less-prominent'>
                                    Faded while Both is ON — your single-side choice is kept.
                                </Text>
                            )}
                        </div>
                        <div className='dtl__config-field dtl__config-field--settlement-sounds'>
                            <div className='dtl__settlement-sound-copy'>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='less-prominent'>
                                        Both
                                    </Text>
                                    <QuestionHint
                                        label='Both'
                                        text="Monitor Over AND Under independently — each side keeps its OWN market assignment (the same symbol or two different symbols), its own signal and its own stake progression. Both sides may purchase on their own qualifying markets, subject to the shared risk limits; only a shared market's same tick is resolved to the stronger side. Default OFF."
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-oua-both'
                                name='Both'
                                is_enabled={bothEnabled}
                                handleToggle={() => onConfigChange({ ouAutomationBothEnabled: !bothEnabled })}
                            />
                        </div>
                        {bothEnabled ? (
                            <>
                                <div className='dtl__config-field'>
                                    <NumberField
                                        label='Over Prediction'
                                        hint='The barrier the bot BUYS for the Over side while Both is ON (default 3). The Over panel of the histogram edits the same value — one source of truth.'
                                        value={config.ouAutomationOverPrediction}
                                        onChange={value =>
                                            onConfigChange({ ouAutomationOverPrediction: clampOuaOverBarrier(value) })
                                        }
                                        min={0}
                                        max={8}
                                        step={1}
                                    />
                                </div>
                                <div className='dtl__config-field'>
                                    <NumberField
                                        label='Under Prediction'
                                        hint='The barrier the bot BUYS for the Under side while Both is ON (default 6). The Under panel of the histogram edits the same value — one source of truth.'
                                        value={config.ouAutomationUnderPrediction}
                                        onChange={value =>
                                            onConfigChange({ ouAutomationUnderPrediction: clampOuaUnderBarrier(value) })
                                        }
                                        min={1}
                                        max={9}
                                        step={1}
                                    />
                                </div>
                            </>
                        ) : (
                            <div className='dtl__config-field'>
                                <NumberField
                                    label={`${singleSide === 'over' ? 'Over' : 'Under'} Prediction`}
                                    hint={`The barrier the bot BUYS on the ${singleSide === 'over' ? 'Over' : 'Under'} side (default ${singleSide === 'over' ? '3' : '6'}). The histogram panels edit the same value — one source of truth.`}
                                    value={
                                        singleSide === 'over'
                                            ? config.ouAutomationOverPrediction
                                            : config.ouAutomationUnderPrediction
                                    }
                                    onChange={value =>
                                        onConfigChange(
                                            singleSide === 'over'
                                                ? { ouAutomationOverPrediction: clampOuaOverBarrier(value) }
                                                : { ouAutomationUnderPrediction: clampOuaUnderBarrier(value) }
                                        )
                                    }
                                    min={singleSide === 'over' ? 0 : 1}
                                    max={singleSide === 'over' ? 8 : 9}
                                    step={1}
                                />
                            </div>
                        )}
                        <div className='dtl__config-field dtl__config-field--settlement-sounds'>
                            <div className='dtl__settlement-sound-copy'>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='less-prominent'>
                                        Scan Eligible Markets
                                    </Text>
                                    <QuestionHint
                                        label='Scan Eligible Markets'
                                        text="While ON, the tool continuously samples your selected market categories, ranks eligible markets and arms a qualifying one per side when a side's market stops qualifying. Each side's market stays sticky while it qualifies for that side."
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-oua-scanner'
                                name='Scan eligible markets'
                                is_enabled={config.ouAutomationScannerEnabled}
                                handleToggle={() =>
                                    onConfigChange({ ouAutomationScannerEnabled: !config.ouAutomationScannerEnabled })
                                }
                            />
                        </div>
                    </div>
                </CollapsibleCard>,
                'main'
            )}

            {wrap(
                <CollapsibleCard
                    title='Live Digit Distribution'
                    subtitle={distributionSubtitle}
                    bodyClassName='dtl__collapsible-card-body--digit-cycle'
                >
                    <OuaDigitSections sections={digitSections} />
                </CollapsibleCard>,
                'digit_distribution'
            )}

            {wrap(
                <CollapsibleCard
                    title='Over/Under Histogram'
                    subtitle={
                        bothEnabled
                            ? `Over Major: buy Over ${overPurchaseBarrier} on Over ${overDataBarrier} data · Under Major: buy Under ${underPurchaseBarrier} on Under ${underDataBarrier} data`
                            : `Major: buy ${singleSide === 'over' ? 'Over' : 'Under'} ${singleSide === 'over' ? overPurchaseBarrier : underPurchaseBarrier} on ${singleSide === 'over' ? `Over ${overDataBarrier}` : `Under ${underDataBarrier}`} data · each panel has its own sampling window`
                    }
                    persistenceKey='digit_trading_lab_histogram_open.over_under_automation'
                >
                    <div className='dtl__histogram-dual'>
                        {bothEnabled ? (
                            <>
                                <OuaHistogramPanel
                                    roleLabel='Over — Major Histogram'
                                    showTradePredictionShadow
                                    roleBadge='MAJOR'
                                    badgeTone='major'
                                    side='over'
                                    tradePrediction={overPurchaseBarrier}
                                    {...majorPanelControls('over')}
                                    windowMode={overMajorWindow.preference.mode}
                                    windowTicks={overMajorWindow.preference.ticks}
                                    onWindowModeChange={overMajorWindow.setMode}
                                    onWindowTicksChange={overMajorWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        overMajorWindow.preference.mode,
                                        overMajorWindow.preference.ticks
                                    )}
                                    selection={overSelection}
                                    marketTag={overSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(overSelection, runtime.sides.over.watchOnly)}
                                    editable
                                    signalIdentity={overSignalIdentity}
                                />
                                <OuaHistogramPanel
                                    roleLabel='Under — Major Histogram'
                                    showTradePredictionShadow
                                    roleBadge='MAJOR'
                                    badgeTone='major'
                                    side='under'
                                    tradePrediction={underPurchaseBarrier}
                                    {...majorPanelControls('under')}
                                    windowMode={underMajorWindow.preference.mode}
                                    windowTicks={underMajorWindow.preference.ticks}
                                    onWindowModeChange={underMajorWindow.setMode}
                                    onWindowTicksChange={underMajorWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        underMajorWindow.preference.mode,
                                        underMajorWindow.preference.ticks
                                    )}
                                    selection={underSelection}
                                    marketTag={underSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(underSelection, runtime.sides.under.watchOnly)}
                                    editable
                                    signalIdentity={underSignalIdentity}
                                />
                            </>
                        ) : singleSide === 'over' ? (
                            <>
                                <OuaHistogramPanel
                                    roleLabel='Major Histogram'
                                    roleBadge='MAJOR'
                                    badgeTone='major'
                                    side='over'
                                    tradePrediction={overPurchaseBarrier}
                                    {...majorPanelControls('over')}
                                    windowMode={singleMajorWindow.preference.mode}
                                    windowTicks={singleMajorWindow.preference.ticks}
                                    onWindowModeChange={singleMajorWindow.setMode}
                                    onWindowTicksChange={singleMajorWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        singleMajorWindow.preference.mode,
                                        singleMajorWindow.preference.ticks
                                    )}
                                    selection={overSelection}
                                    marketTag={overSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(overSelection, runtime.sides.over.watchOnly)}
                                    editable
                                    signalIdentity={overSignalIdentity}
                                />
                                <OuaHistogramPanel
                                    roleLabel='Confirmation Histogram'
                                    roleBadge='CONFIRMATION'
                                    badgeTone='confirmation'
                                    side='over'
                                    {...confirmationControls('over')}
                                    windowMode={confirmationWindow.preference.mode}
                                    windowTicks={confirmationWindow.preference.ticks}
                                    onWindowModeChange={confirmationWindow.setMode}
                                    onWindowTicksChange={confirmationWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        confirmationWindow.preference.mode,
                                        confirmationWindow.preference.ticks
                                    )}
                                    selection={overSelection}
                                    marketTag={overSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(overSelection, runtime.sides.over.watchOnly)}
                                    editable
                                />
                            </>
                        ) : (
                            <>
                                <OuaHistogramPanel
                                    roleLabel='Major Histogram'
                                    roleBadge='MAJOR'
                                    badgeTone='major'
                                    side='under'
                                    tradePrediction={underPurchaseBarrier}
                                    {...majorPanelControls('under')}
                                    windowMode={singleMajorWindow.preference.mode}
                                    windowTicks={singleMajorWindow.preference.ticks}
                                    onWindowModeChange={singleMajorWindow.setMode}
                                    onWindowTicksChange={singleMajorWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        singleMajorWindow.preference.mode,
                                        singleMajorWindow.preference.ticks
                                    )}
                                    selection={underSelection}
                                    marketTag={underSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(underSelection, runtime.sides.under.watchOnly)}
                                    editable
                                    signalIdentity={underSignalIdentity}
                                />
                                <OuaHistogramPanel
                                    roleLabel='Confirmation Histogram'
                                    roleBadge='CONFIRMATION'
                                    badgeTone='confirmation'
                                    side='under'
                                    {...confirmationControls('under')}
                                    windowMode={confirmationWindow.preference.mode}
                                    windowTicks={confirmationWindow.preference.ticks}
                                    onWindowModeChange={confirmationWindow.setMode}
                                    onWindowTicksChange={confirmationWindow.setCustomTicks}
                                    effectiveWindow={resolveOuaPanelWindow(
                                        confirmationWindow.preference.mode,
                                        confirmationWindow.preference.ticks
                                    )}
                                    selection={underSelection}
                                    marketTag={underSelection?.displayName ?? null}
                                    marketStatus={panelMarketStatus(underSelection, runtime.sides.under.watchOnly)}
                                    editable
                                />
                            </>
                        )}
                    </div>
                </CollapsibleCard>,
                'histogram'
            )}

            {wrap(
                <CollapsibleCard
                    title='Automation'
                    subtitle={`${runtime.running ? 'Running' : 'Stopped'} · Over: ${runtime.sides.over.marketDisplayName ?? 'no market'}${bothEnabled ? ` · Under: ${runtime.sides.under.marketDisplayName ?? 'no market'}` : ''}`}
                    defaultOpen={false}
                    persistenceKey='digit_trading_lab_oua_automation_open'
                >
                    <div className='dtl__oua-automation'>
                        <div className='dtl__oua-automation-strategy'>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Strategy
                                </Text>
                                <QuestionHint label='Automation strategy' text={strategyHint} />
                            </span>
                        </div>
                        <div className='dtl__oua-controls'>
                            <NumberField
                                label='Over signal data barrier'
                                value={overDataBarrier}
                                onChange={value => onConfigChange({ ouAutomationOverDataBarrier: clampOuaOverBarrier(value) })}
                                min={0}
                                max={8}
                                step={1}
                            />
                            <NumberField
                                label='Under signal data barrier'
                                value={underDataBarrier}
                                onChange={value => onConfigChange({ ouAutomationUnderDataBarrier: clampOuaUnderBarrier(value) })}
                                min={1}
                                max={9}
                                step={1}
                            />
                            <label className='dtl__oua-control'>
                                <span className='dtl__oua-control-label'>Maximum pullbacks before rebound</span>
                                <select
                                    className='dtl__histogram-major-select'
                                    value={config.ouAutomationPullbacks}
                                    onChange={event =>
                                        onConfigChange({ ouAutomationPullbacks: event.target.value === '2' ? 2 : 1 })
                                    }
                                >
                                    <option value='1'>Up to 1 pullback</option>
                                    <option value='2'>Up to 2 pullbacks</option>
                                </select>
                            </label>
                            <NumberField
                                label='Distribution Threshold (%)'
                                hint='A losing digit qualifies only STRICTLY below this value. Default 9.8 — a digit at exactly 9.8 fails. Applies to this tool only.'
                                value={config.ouAutomationThreshold}
                                onChange={value =>
                                    onConfigChange({
                                        ouAutomationThreshold: Math.min(
                                            OUA_THRESHOLD_MAX,
                                            Math.max(OUA_THRESHOLD_MIN, value)
                                        ),
                                    })
                                }
                                min={OUA_THRESHOLD_MIN}
                                max={OUA_THRESHOLD_MAX}
                                step={0.1}
                                suffix='%'
                            />
                            <NumberField
                                label='Trade Prediction Minimum (%)'
                                hint='Minimum winning-digit percentage on the trade prediction barrier for a new signal. Uses the same market and Major Histogram sample.'
                                value={config.ouAutomationPredictionMinimum}
                                onChange={value => onConfigChange({ ouAutomationPredictionMinimum: Math.min(100, Math.max(0, value)) })}
                                min={0}
                                max={100}
                                step={0.1}
                                suffix='%'
                            />
                            <NumberField
                                label='Equality Tolerance (pp)'
                                hint='Inspection only: marks near equality within this many percentage points. Entry uses an upward crossing or a confirmed retest.'
                                value={config.ouAutomationEqualityTolerance}
                                onChange={value =>
                                    onConfigChange({
                                        ouAutomationEqualityTolerance: Math.min(
                                            OUA_EQUALITY_TOLERANCE_MAX,
                                            Math.max(OUA_EQUALITY_TOLERANCE_MIN, value)
                                        ),
                                    })
                                }
                                min={OUA_EQUALITY_TOLERANCE_MIN}
                                max={OUA_EQUALITY_TOLERANCE_MAX}
                                step={0.05}
                                suffix='pp'
                            />
                        </div>
                        <div className='dtl__oua-gates'>
                            {(['over', 'under'] as OuaSide[]).map(side => {
                                const sideRuntime = runtime.sides[side];
                                const enabled = bothEnabled || side === singleSide;
                                const result = sideResult(side);
                                const qualification =
                                    side === 'over' ? (result?.over ?? null) : (result?.under ?? null);
                                const purchaseBarrier = side === 'over' ? overPurchaseBarrier : underPurchaseBarrier;
                                return (
                                    <div
                                        key={side}
                                        className={classNames('dtl__oua-gate', { 'dtl__oua-gate--disabled': !enabled })}
                                    >
                                        <span className='dtl__oua-gate-heading' style={{ color: ouaAccentFor(side) }}>
                                            {`${side === 'over' ? 'Over' : 'Under'} gate — buy ${side === 'over' ? `Over ${purchaseBarrier}` : `Under ${purchaseBarrier}`}`}
                                        </span>
                                        <span className='dtl__oua-gate-market'>
                                            {sideRuntime.marketDisplayName
                                                ? `${sideRuntime.marketDisplayName}${sideRuntime.watchOnly ? ' (watch-only)' : ''}`
                                                : 'No market assigned'}
                                        </span>
                                        {qualification ? (
                                            <>
                                                <span className='dtl__oua-gate-digits'>
                                                    {qualification.digits.map((digit, index) => (
                                                        <span
                                                            key={digit}
                                                            className={classNames('dtl__oua-gate-digit', {
                                                                'dtl__oua-gate-digit--pass':
                                                                    qualification.digitPercentages[index] <
                                                                    config.ouAutomationThreshold,
                                                            })}
                                                        >
                                                            {`${digit}: ${qualification.digitPercentages[index].toFixed(2)}%`}
                                                        </span>
                                                    ))}
                                                    {qualification.bonusDigit !== null && (
                                                        <span
                                                            className={classNames(
                                                                'dtl__oua-gate-digit',
                                                                'dtl__oua-gate-digit--bonus',
                                                                { 'dtl__oua-gate-digit--pass': qualification.bonus }
                                                            )}
                                                        >
                                                            {`${qualification.bonusDigit}: ${qualification.bonusPercentage.toFixed(2)}% (bonus)`}
                                                        </span>
                                                    )}
                                                </span>
                                                <span className='dtl__oua-gate-verdict'>
                                                    {qualification.qualified
                                                        ? 'PASS — each digit strictly below threshold'
                                                        : 'FAIL — waiting for eligible digits'}
                                                </span>
                                            </>
                                        ) : (
                                            <span className='dtl__oua-gate-verdict'>
                                                {sideRuntime.marketSymbol
                                                    ? 'Waiting for the market&apos;s sample…'
                                                    : 'Waiting for the scanner to assign a market…'}
                                            </span>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        <div className='dtl__oua-signals'>
                            <OuaSignalRow
                                side='over'
                                status={signalStatus.over}
                                nearTolerance={config.ouAutomationEqualityTolerance}
                                enabled={bothEnabled || singleSide === 'over'}
                                pairingLabel={`Over ${overDataBarrier} vs Under ${underDataBarrier}`}
                                marketLabel={runtime.sides.over.marketDisplayName}
                            />
                            <OuaSignalRow
                                side='under'
                                status={signalStatus.under}
                                nearTolerance={config.ouAutomationEqualityTolerance}
                                enabled={bothEnabled || singleSide === 'under'}
                                pairingLabel={`Under ${underDataBarrier} vs Over ${overDataBarrier}`}
                                marketLabel={runtime.sides.under.marketDisplayName}
                            />
                        </div>
                        <div className='dtl__oua-safeguards'>
                            {(['over', 'under'] as OuaSide[]).map(side => {
                                const sideRuntime = runtime.sides[side];
                                if (!sideRuntime.enabled) return null;
                                return (
                                    <span key={side}>
                                        <Text
                                            size='xxs'
                                            color='less-prominent'
                                        >{`${side === 'over' ? 'Over' : 'Under'} market:`}</Text>{' '}
                                        {sideRuntime.marketDisplayName ?? '—'}
                                        {sideRuntime.watchOnly ? ' (watch-only — execution blocked)' : ''}
                                        {sideRuntime.nextStake !== null
                                            ? ` · next stake ${sideRuntime.nextStake.toFixed(2)}`
                                            : ''}
                                        {sideRuntime.lastTickAt
                                            ? ` · last tick ${new Date(sideRuntime.lastTickAt).toLocaleTimeString()}`
                                            : ''}
                                    </span>
                                );
                            })}
                            <span>
                                <Text size='xxs' color='less-prominent'>
                                    Both:
                                </Text>{' '}
                                {bothEnabled ? 'ON' : 'OFF'}
                            </span>
                            <span>
                                <Text size='xxs' color='less-prominent'>
                                    In-flight:
                                </Text>{' '}
                                {runtime.inFlight || runtime.waitingSettlement ? 'Yes' : 'No'}
                            </span>
                            <span>
                                <Text size='xxs' color='less-prominent'>
                                    Scanner:
                                </Text>{' '}
                                {scannerSubtitle}
                            </span>
                            {disconnected && (
                                <span className='dtl__oua-error'>
                                    Disconnected — the scanner resubscribes automatically on reconnect.
                                </span>
                            )}
                            {runtime.configError && <span className='dtl__oua-error'>{runtime.configError}</span>}
                            {runtime.lastReason && (
                                <span className='dtl__oua-lastreason'>
                                    <Text size='xxs' color='less-prominent'>
                                        Last decision:
                                    </Text>{' '}
                                    {runtime.lastReason}
                                </span>
                            )}
                        </div>
                    </div>
                </CollapsibleCard>,
                'automation'
            )}
        </HintsBehindQuestion>
    );
};

export default OverUnderAutomationWorkspace;

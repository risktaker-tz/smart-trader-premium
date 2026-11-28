// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — STEP INDEX HEDGING AUTOMATION CARD
//
// An independent, standalone card in the Rise/Fall contract view (placed
// by default directly below the existing "Hedging (Rise + Fall)" card).
// It monitors the user-selected STEP INDEX markets using the Rise/Fall
// CONFIRMATION histogram as its signal source and executes through the
// EXISTING Trading Lab pipeline (startTrading → fireTrade) — never
// through a new connection, purchase path or money-management change.
//
// Monitoring model (a replica of the lab's other automatic market
// monitors — Matches/Differs/OUP scanners):
//   • every selected market is monitored INDEPENDENTLY — its own quote
//     buffer, its own signal state machine, its own tick subscription on
//     the SHARED api_base WebSocket (multiple tick subscriptions on one
//     connection — no extra sockets, no tick rate-limit pressure);
//   • all selected markets are subscribed ONCE when monitoring starts and
//     stay subscribed for the monitor's lifetime — there are NO rescan
//     cycles: no unqualified-market unsubscription, no re-sampling loop,
//     the same principle the existing scanners follow. Only a market
//     whose subscription attempt FAILED is retried on a slow cadence;
//   • the market currently selected in the lab is monitored like every
//     other selected market — if no market qualifies, the user's step
//     index stays selected until it qualifies, or the next available
//     qualified market is armed for execution the moment its conditions
//     are met;
//   • markets are ranked by qualifying percentage, highest first, always
//     from actual live data.
//
// Toggles (independent — trades require BOTH):
//   • ENABLE AUTOMATION — monitor-only: ranking, sequence progress and
//     signals. It never trades by itself.
//   • AUTO EXECUTE — when also on, a fully-armed signal executes WITHOUT
//     the Start button (one execution per qualifying event).
//
// Signal semantics (see step-index-hedging-engine.ts): the configured
// filters qualify the market FIRST — the moving-average trend (default
// 5-minute candles, bullish or bearish — configurable or disable-able)
// and, when enabled, the Bollinger Band filter (together with the MA or
// alone) must pass BEFORE the market is allowed into the confirmation
// walk at all; on a failing-filter observation the machine freezes (an
// unfiltered/consolidating market is ignored towards the next step).
// While filtered, the user-configured confirmation sequence runs —
// THRESHOLD REACHED (default 73%) first, then any order of DECLINE (one
// strict drop of the qualifying percentage) and RETEST (back at/above
// the ACTIVE reference — the initial threshold on the normal path, the
// second threshold on the momentum path) steps, each with its own
// repeat count (e.g. threshold → 1 decline → 1 retest → 1 decline);
// the default [threshold → one decline] is the original one-decline
// strategy — and the arm edge fires exactly on the observation that
// completes the sequence under a passing filter.
//
// Money management — nothing is invented here: executions reuse the
// application-wide money-management settings and the existing execution
// pipeline. A qualifying signal runs the configured number of immediate
// trades (default 1); a WIN ends the cycle (monitoring resumes for the
// next valid signal); a LOSS gets up to the configured number of
// immediate recovery attempts on the SAME market with the existing
// configured money-management rules; after those settle — win or lose —
// the cycle is over and a fresh qualifying signal is required. The
// market is never switched during recovery and the configured limits
// are never exceeded.
//
// The card is collapsed by default, the master toggle is DISABLED by
// default, and settings persist through the lab's existing per-contract
// config persistence. The confirmation window follows EXACTLY whatever
// the user configured for the Rise/Fall Histogram card's CONFIRMATION
// section (same preference storage) — or that section's admin default
// when left on DEFAULT. Instructions live behind the "?" help icon to
// keep the card clean. Nothing else in the lab is touched.
// ═══════════════════════════════════════════════════════════════════════
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import Icon from '@/components/shared_ui/icon/icon';
import Text from '@/components/shared_ui/text';
import ToggleSwitch from '@/components/shared_ui/toggle-switch/toggle-switch';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useTradingLabHistogramDefaults } from '@/utils/trading-lab-histogram-defaults';
import CollapsibleCard from './collapsible-card';
import {
    CONFIRMATION_HISTORY_MIN,
    resolveHistogramDefaultWindow,
    type THistogramDefaultWindowResolution,
    toConfirmationStorageKey,
    useHistogramWindowPreference,
} from './distribution-histogram-card';
// Shared form fields — the exact same styling/hint conventions as every
// other Trading Lab card.
import { DropdownField, HintsBehindQuestion, NumberField, QuestionHint } from './form-fields';
import {
    advanceStepIndexMarketSignal,
    computeRiseFallPercentages,
    createDefaultStepIndexSequence,
    createStepIndexCycleLockRegistry,
    createStepIndexMarketRuntime,
    describeStepIndexHedgingSettings,
    describeStepIndexSequence,
    enterStepIndexPostExecutionLock,
    evaluateStepIndexBollingerFilter,
    evaluateStepIndexTrend,
    groupStepIndexSequenceSteps,
    isStepIndexActiveSymbol,
    isStepIndexMarketOpen,
    isStepIndexSequenceComplete,
    rankStepIndexMarkets,
    resetStepIndexMarketRuntime,
    resolveQualifyingObservation,
    STEP_INDEX_BB_APPLIED_PRICE_OPTIONS,
    STEP_INDEX_BB_LOWER_BAND_REFERENCE_OPTIONS,
    STEP_INDEX_BB_UPPER_BAND_REFERENCE_OPTIONS,
    STEP_INDEX_HEDGING_BB_DEVIATION_MAX,
    STEP_INDEX_HEDGING_BB_DEVIATION_MIN,
    STEP_INDEX_HEDGING_BB_PERIOD_MAX,
    STEP_INDEX_HEDGING_BB_PERIOD_MIN,
    STEP_INDEX_HEDGING_MA_PERIOD_MAX,
    STEP_INDEX_HEDGING_MA_PERIOD_MIN,
    STEP_INDEX_HEDGING_SECOND_THRESHOLD_MAX,
    STEP_INDEX_HEDGING_THRESHOLD_MAX,
    STEP_INDEX_HEDGING_THRESHOLD_MIN,
    STEP_INDEX_RECOVERY_ATTEMPTS_MAX,
    STEP_INDEX_SEQUENCE_MAX_STEPS,
    STEP_INDEX_TRADES_PER_SIGNAL_MAX,
    STEP_INDEX_TREND_TIMEFRAME_OPTIONS,
    stepIndexBollingerCandleCount,
    stepIndexSignalSettingsKey,
    stepIndexTrendAllows,
    stepIndexTrendCandleCount,
    type TStepIndexBollingerState,
    type TStepIndexCycleLockRegistry,
    type TStepIndexHedgingSettings,
    type TStepIndexMarketRow,
    type TStepIndexSequenceGroup,
    type TStepIndexSequenceStep,
    type TStepIndexSide,
} from './step-index-hedging-engine';
import { type CandleData, fetchCandlesForScanner, TIMEFRAME_GRANULARITIES } from './trend-scanner-utils';

// ─── Runtime bridge (provided by DigitTradingLabInner) ──────────────────
export type TStepIndexHedgingSignal = {
    symbol: string;
    displayName: string;
    side: TStepIndexSide;
    /** Qualifying percentage at arm time. */
    percent: number;
    /** Unique per qualifying event — the execution dedupe key. */
    signalKey: string;
    qualifiedAtMs: number;
    /** True when this is a recovery attempt the lab arms itself after a
     * losing execution (same market, existing MM stakes) — one of the
     * user-configured recovery attempts, never a fresh signal. */
    isRecovery?: boolean;
    /** True when this is one of the signal's remaining IMMEDIATE trades
     * (trades 2..N of the configured per-signal count — same market, no
     * re-qualification). */
    isImmediateContinuation?: boolean;
    /** Live eligibility revalidation, evaluated by the lab IMMEDIATELY
     * before the purchase executes ("never execute an unqualified or
     * stale signal"). False → the signal is dropped, never executed.
     * Continuations/recoveries bypass it (immediate by design). */
    revalidate?: () => boolean;
};

export type TStepIndexHedgingBridge = {
    /** Latch a fresh qualifying signal for gated execution (starts the
     * Rise/Fall run when needed — no Start button required). The bridge
     * itself re-verifies BOTH toggles before executing.
     *
     * Returns TRUE when the signal was accepted (latched for execution) —
     * the card then enters the post-execution cycle lock, so the same
     * qualification cycle can never execute twice. FALSE on any refusal
     * (toggles off, an open continuation cycle, an unauthenticated
     * connection, a strictly higher signal already latched) — nothing
     * executed, so the market simply re-qualifies with a fresh sequence. */
    armSignal: (signal: TStepIndexHedgingSignal) => boolean;
};

export const StepIndexHedgingBridgeContext = React.createContext<TStepIndexHedgingBridge | null>(null);

// The Rise/Fall Histogram card's confirmation-window preference — SHARED
// with that card via the same storage key, so the automation always
// analyses exactly the confirmation histogram the user sees (their own
// configured window, or the section's admin default).
const RF_HISTOGRAM_PERSISTENCE_KEY = 'digit_trading_lab_histogram_open.rise_fall';

// ─── Monitoring constants (matches-scanner conventions) ─────────────────
const SAMPLE_BATCH_CONCURRENCY = 4; // markets subscribed per batch (same as the other scanners)
const TICK_HISTORY_FETCH_MAX = 5000; // Deriv's per-request tick history cap
const PUBLISH_THROTTLE_MS = 250; // ranked-list UI refresh cadence
const DISCOVERY_REFRESH_MS = 60000; // step index market list refresh cadence
const SUBSCRIBE_RETRY_MS = 60000; // ONLY failed subscriptions are retried — never a rescan cycle

/** Mirrored automation cycle accounting — REMOVED: the automation no
 * longer keeps its own win-target/recovery-limit books. Money management
 * is the application-wide settings through the existing pipeline, plus
 * the fixed single-recovery policy tracked by the lab itself. */

type TMarketMonitorState = {
    symbol: string;
    displayName: string;
    quotes: number[];
    runtime: ReturnType<typeof createStepIndexMarketRuntime>;
    trendState: ReturnType<typeof evaluateStepIndexTrend>['state'];
    trendCandleKey: string;
    trendCandles: CandleData[];
    trendNextRefreshEpoch: number;
    trendFetchInFlight: boolean;
    /** Bollinger Band filter state + its OWN-timeframe candle cache —
     * refreshed on the same boundary cadence as the MA series. */
    bbState: TStepIndexBollingerState;
    bbCandleKey: string;
    bbCandles: CandleData[];
    bbNextRefreshEpoch: number;
    bbFetchInFlight: boolean;
    subscribed: boolean;
    /** Epoch ms of the last subscription ATTEMPT (retry throttling for
     * failed subscriptions only — live subscriptions are never dropped). */
    lastAttemptAtEpochMs: number;
    subscriptionId: string | null;
    messageSubscription: { unsubscribe?: () => void } | null;
    lastArmedAt: number | null;
    lastArmedLabel: string | null;
};

const discoverStepIndexMarkets = async (): Promise<{ symbol: string; displayName: string }[]> => {
    let activeSymbols = (api_base?.active_symbols ?? []) as Record<string, unknown>[];
    if ((!activeSymbols || !activeSymbols.length) && api_base?.api) {
        try {
            const response: any = await api_base.api.send({ active_symbols: 'brief' });
            activeSymbols = response?.active_symbols ?? [];
        } catch {
            /* discovery retries on the next cadence */
        }
    }
    return (activeSymbols || [])
        .filter(entry => isStepIndexMarketOpen(entry) && isStepIndexActiveSymbol(entry))
        .map(entry => ({
            symbol: String(entry.symbol ?? entry.underlying_symbol ?? ''),
            displayName: String(entry.display_name ?? entry.symbol ?? ''),
        }))
        .filter(entry => entry.symbol !== '');
};

const statusLabelFor = (row: TStepIndexMarketRow): string =>
    row.qualification === 'ready'
        ? 'READY'
        : row.qualification === 'signal'
          ? 'SIGNAL'
          : row.qualification === 'cooldown'
            ? 'COOLDOWN'
            : row.sequenceStep > 0
              ? `STEP ${Math.min(row.sequenceStep + 1, row.sequenceLength)}/${row.sequenceLength}`
              : row.percent !== null
                ? 'WATCHING'
                : 'SAMPLING';

const trendLabelFor = (state: string): string =>
    state === 'bullish'
        ? 'Bullish MA'
        : state === 'bearish'
          ? 'Bearish MA'
          : state === 'neutral'
            ? 'No clear MA'
            : 'MA —';

const bbLabelFor = (state: string): string =>
    state === 'bullish'
        ? 'BB Bullish'
        : state === 'bearish'
          ? 'BB Bearish'
          : state === 'neutral'
            ? 'No BB breakout'
            : 'BB —';

const SEQUENCE_STEP_LABELS: Record<TStepIndexSequenceStep, string> = {
    threshold: 'Threshold',
    decline: 'Decline',
    retest: 'Retest',
};

// ─── The card ───────────────────────────────────────────────────────────
type TStepIndexHedgingCardProps = {
    settings: TStepIndexHedgingSettings;
    onSettingsChange: (patch: Partial<TStepIndexHedgingSettings>) => void;
    /** The lab's currently selected market — monitored like every other
     * selected market ("keep that specific step index selected until it
     * qualifies"). */
    selectedMarketSymbol: string;
    /** Whether a Rise/Fall run is currently active (status display). */
    runActive: boolean;
};

export const StepIndexHedgingAutomationCard = ({
    settings,
    onSettingsChange,
    selectedMarketSymbol,
    runActive,
}: TStepIndexHedgingCardProps) => {
    const bridge = useContext(StepIndexHedgingBridgeContext);
    const { status: defaultsStatus, getValue } = useTradingLabHistogramDefaults();
    const [helpOpen, setHelpOpen] = useState(false);

    // SHARED confirmation window preference — the exact same storage key
    // the Rise/Fall Histogram card's CONFIRMATION section uses. Editing it
    // here updates that card and vice versa; the automation never analyses
    // a different window than the one displayed.
    const {
        preference: windowPreference,
        setMode: setWindowMode,
        setCustomTicks: setWindowCustomTicks,
    } = useHistogramWindowPreference(toConfirmationStorageKey(RF_HISTOGRAM_PERSISTENCE_KEY), CONFIRMATION_HISTORY_MIN);
    const confirmationResolution: THistogramDefaultWindowResolution =
        windowPreference.mode === 'custom'
            ? windowPreference.ticks !== undefined
                ? { kind: 'window', window: windowPreference.ticks }
                : { kind: 'unavailable' }
            : resolveHistogramDefaultWindow(getValue('riseFallConfirmation'), defaultsStatus);
    const confirmationWindow = confirmationResolution.kind === 'window' ? confirmationResolution.window : null;

    const [discovered, setDiscovered] = useState<{ symbol: string; displayName: string }[]>([]);
    const [rows, setRows] = useState<TStepIndexMarketRow[]>([]);
    const [statusText, setStatusText] = useState('OFF');

    // Latest settings for per-tick reads (no monitor restart on threshold/
    // mode/side/trend/sequence edits — the monitor lifecycle only depends
    // on the master toggle, the selected market set and the window).
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const windowRef = useRef<number | null>(confirmationWindow);
    windowRef.current = confirmationWindow;
    const bridgeRef = useRef(bridge);
    bridgeRef.current = bridge;
    const selectedSymbolRef = useRef(selectedMarketSymbol);
    selectedSymbolRef.current = selectedMarketSymbol;

    const monitorSettingsKey = `${settings.trendEnabled}|${settings.trendTimeframe}|${settings.trendMaPeriod}`;
    const monitorSettingsKeyRef = useRef(monitorSettingsKey);
    monitorSettingsKeyRef.current = monitorSettingsKey;

    // Signal-definition changes (threshold / sequence order+counts /
    // execution mode / side) INVALIDATE every in-progress machine state:
    // stale progress under the old definition would show false
    // READY/qualified statuses and could even arm instantly under a
    // shortened sequence. The monitor registers a reset hook; the effect
    // below fires it whenever the definition key changes — every market
    // restarts from WATCHING and re-qualifies dynamically under the new
    // settings (qualification, ranking and eligibility all follow).
    const signalDefinitionKey = stepIndexSignalSettingsKey(settings);
    const signalResetRef = useRef<(() => void) | null>(null);
    const firstSignalDefinitionRef = useRef(true);

    // Session-scoped registry of the markets holding a post-execution cycle
    // lock. It survives monitor/subscription restarts (market-set changes,
    // window edits, discovery refreshes — live subscription switching must
    // never release a qualification cycle that already executed) and
    // signal-definition edits; it is cleared ONLY when the master toggle
    // switches monitoring off (a full session stop — the lab accepts fresh
    // signals again from there).
    const cycleLocksRef = useRef<TStepIndexCycleLockRegistry>(createStepIndexCycleLockRegistry());

    // ── Discovery ──
    useEffect(() => {
        if (!settings.enabled) {
            setDiscovered([]);
            return;
        }
        let active = true;
        const discover = () => {
            discoverStepIndexMarkets()
                .then(markets => {
                    if (active) setDiscovered(markets);
                })
                .catch(() => {
                    /* retry on the next cadence */
                });
        };
        discover();
        const interval = setInterval(discover, DISCOVERY_REFRESH_MS);
        return () => {
            active = false;
            clearInterval(interval);
        };
    }, [settings.enabled]);

    const discoveredKey = useMemo(
        () =>
            discovered
                .map(entry => entry.symbol)
                .sort()
                .join('|'),
        [discovered]
    );
    const selectedSymbolsKey = useMemo(
        () =>
            discovered
                .filter(entry => settings.markets[entry.symbol] !== false)
                .map(entry => entry.symbol)
                .sort()
                .join('|'),
        [discovered, settings.markets]
    );

    // Discovered markets snapshot for the monitor start (displayName lookup).
    const discoveredInfoRef = useRef<{ symbol: string; displayName: string }[]>([]);
    discoveredInfoRef.current = discovered;

    const windowReady = confirmationWindow !== null;
    const bridgeReady = bridge !== null;

    // ── Market monitor lifecycle ──
    useEffect(() => {
        const currentSettings = settingsRef.current;
        const windowTicks = windowRef.current;
        if (!currentSettings.enabled || !bridgeRef.current || windowTicks === null || !selectedSymbolsKey) {
            if (!currentSettings.enabled) {
                // A full monitoring-session stop is the ONLY place post-
                // execution cycle locks are dropped wholesale (see
                // cycleLocksRef above).
                cycleLocksRef.current.clear();
            }
            setRows([]);
            setStatusText(
                currentSettings.enabled
                    ? windowTicks === null
                        ? 'Waiting for the confirmation window configuration…'
                        : !discoveredKey
                          ? 'Discovering step index markets…'
                          : 'Select at least one step index market.'
                    : 'OFF'
            );
            return;
        }

        let active = true;
        const states = new Map<string, TMarketMonitorState>();
        let publishTimer: ReturnType<typeof setTimeout> | null = null;
        const symbols = selectedSymbolsKey.split('|');

        const buildRow = (state: TMarketMonitorState): TStepIndexMarketRow => {
            const histogram = computeRiseFallPercentages(state.quotes, windowTicks);
            const rowSettings = settingsRef.current;
            const histogramSettings = { executionMode: rowSettings.executionMode, side: rowSettings.side };
            const qualifying = histogram ? resolveQualifyingObservation(histogram, histogramSettings) : null;
            const trendPassed = stepIndexTrendAllows(rowSettings, state.trendState, state.bbState);
            const sequenceComplete = isStepIndexSequenceComplete(state.runtime, rowSettings);
            return {
                symbol: state.symbol,
                displayName: state.displayName,
                percent: qualifying?.percent ?? null,
                side: qualifying?.side ?? null,
                sequenceStep: state.runtime.stepIndex,
                sequenceLength: rowSettings.sequenceSteps.length,
                trendState: state.trendState,
                bbState: state.bbState,
                trendPassed,
                // READY is reserved for the genuinely executable state:
                // sequence complete, trend passing, arm edge not fired.
                // A complete machine whose edge already fired (monitor-only
                // latch) reports SIGNAL — informational, never executable.
                qualification: state.runtime.cycleLocked
                    ? 'cooldown'
                    : sequenceComplete && trendPassed
                      ? state.runtime.signaled
                          ? 'signal'
                          : 'ready'
                      : state.runtime.stepIndex >= 1
                        ? 'threshold'
                        : 'none',
                sampleSize: histogram?.sampleSize ?? 0,
                subscribed: state.subscribed,
                lastArmedAt: state.lastArmedAt,
            };
        };

        const schedulePublish = () => {
            if (!active || publishTimer) return;
            publishTimer = setTimeout(() => {
                publishTimer = null;
                if (!active) return;
                setRows(rankStepIndexMarkets(Array.from(states.values()).map(buildRow)));
            }, PUBLISH_THROTTLE_MS);
        };

        const evaluateMarket = (state: TMarketMonitorState) => {
            if (!active) return;
            const rowSettings = settingsRef.current;
            const windowTicksNow = windowRef.current;
            if (windowTicksNow === null) return;

            // Trend candle refresh (boundary-cadenced, settings-aware).
            const trendKey = `${rowSettings.trendTimeframe}:${rowSettings.trendMaPeriod}`;
            if (rowSettings.trendEnabled) {
                const granularity = TIMEFRAME_GRANULARITIES[rowSettings.trendTimeframe];
                const nowEpoch = Math.floor(Date.now() / 1000);
                const needsRefresh =
                    state.trendCandleKey !== trendKey ||
                    !state.trendCandles.length ||
                    nowEpoch >= state.trendNextRefreshEpoch;
                if (needsRefresh && !state.trendFetchInFlight && api_base?.api) {
                    state.trendFetchInFlight = true;
                    state.trendCandleKey = trendKey;
                    void (async () => {
                        try {
                            const candles = await fetchCandlesForScanner(
                                api_base.api,
                                state.symbol,
                                granularity,
                                stepIndexTrendCandleCount(rowSettings.trendMaPeriod)
                            );
                            if (!active) return;
                            if (candles.length) {
                                state.trendCandles = candles;
                                state.trendState = evaluateStepIndexTrend(candles, rowSettings.trendMaPeriod).state;
                                state.trendNextRefreshEpoch =
                                    Math.floor(nowEpoch / granularity) * granularity + granularity;
                            } else {
                                state.trendNextRefreshEpoch = nowEpoch + 30;
                            }
                        } catch {
                            state.trendNextRefreshEpoch = Math.floor(Date.now() / 1000) + 30;
                        } finally {
                            state.trendFetchInFlight = false;
                        }
                    })();
                }
            } else if (state.trendState !== 'unknown') {
                state.trendState = 'unknown';
            }

            // Bollinger Band filter refresh (boundary-cadenced, settings-
            // aware) — the filter fetches its OWN timeframe, independent of
            // the MA series. Off → the state stays 'unknown' and the gate
            // ignores it entirely (legacy behaviour, byte-identical).
            // The band references are part of the key so a reference edit
            // re-evaluates the cached settings immediately.
            const bbKey = `${rowSettings.bbFilterTimeframe}:${rowSettings.bbFilterPeriod}:${rowSettings.bbFilterDeviation}:${rowSettings.bbFilterAppliedPrice}:${rowSettings.bbFilterUpperBandReference}:${rowSettings.bbFilterLowerBandReference}`;
            if (rowSettings.bbFilterEnabled) {
                const bbGranularity = TIMEFRAME_GRANULARITIES[rowSettings.bbFilterTimeframe];
                const bbNowEpoch = Math.floor(Date.now() / 1000);
                const bbNeedsRefresh =
                    state.bbCandleKey !== bbKey ||
                    !state.bbCandles.length ||
                    bbNowEpoch >= state.bbNextRefreshEpoch;
                if (bbNeedsRefresh && !state.bbFetchInFlight && api_base?.api) {
                    state.bbFetchInFlight = true;
                    state.bbCandleKey = bbKey;
                    void (async () => {
                        try {
                            const candles = await fetchCandlesForScanner(
                                api_base.api,
                                state.symbol,
                                bbGranularity,
                                stepIndexBollingerCandleCount(rowSettings.bbFilterPeriod)
                            );
                            if (!active) return;
                            if (candles.length) {
                                state.bbCandles = candles;
                                state.bbState = evaluateStepIndexBollingerFilter(candles, rowSettings).state;
                                state.bbNextRefreshEpoch =
                                    Math.floor(bbNowEpoch / bbGranularity) * bbGranularity + bbGranularity;
                            } else {
                                state.bbNextRefreshEpoch = bbNowEpoch + 30;
                            }
                        } catch {
                            state.bbNextRefreshEpoch = Math.floor(Date.now() / 1000) + 30;
                        } finally {
                            state.bbFetchInFlight = false;
                        }
                    })();
                }
            } else if (state.bbState !== 'unknown') {
                state.bbState = 'unknown';
            }

            // Signal machine (pure engine) — the user's confirmation
            // sequence, then the trend filter (MA + the Bollinger Band
            // filter when enabled), then the single arm edge.
            const histogram = computeRiseFallPercentages(state.quotes, windowTicksNow);
            const trendPassed = stepIndexTrendAllows(rowSettings, state.trendState, state.bbState);
            const evaluation = advanceStepIndexMarketSignal(state.runtime, histogram, rowSettings, trendPassed);
            state.runtime = evaluation.runtime;
            // Keep the session lock registry in sync with the machine: a
            // genuine fresh qualification (drop below the initial threshold)
            // or a second-threshold momentum reach releases the market here.
            if (!evaluation.runtime.cycleLocked) cycleLocksRef.current.release(state.symbol);

            if (evaluation.armed && evaluation.side && evaluation.percent !== null) {
                const qualifiedAtMs = Date.now();
                // Live revalidation for the lab: evaluated IMMEDIATELY before
                // the purchase executes. The signal stays valid only while
                //   • the signal-definition settings are unchanged,
                //   • this arm is still the market's latest (no newer signal
                //     replaced it),
                //   • no fresh threshold crossing started since the arm (the
                //     entry premise is intact — a re-cross means the market
                //     moved on to a new sequence),
                //   • the market still streams live data and the trend still
                //     passes. Otherwise the signal is STALE — dropped.
                const signalSettingsKey = stepIndexSignalSettingsKey(settingsRef.current);
                // Set SYNCHRONOUSLY when the bridge ACCEPTS this arm (the
                // acceptance is known before any gated execution runs — the
                // arm returns before the fireTrade timeout fires). Acceptance
                // replaces this market's runtime with the post-execution
                // cycle lock (stepIndex 0), so the lock itself must never
                // void the signal it just accepted — including a momentum
                // tick that unlocks the cycle and credits the threshold step
                // between the latch and the gated execution. Every other
                // staleness guard (subscription, arm identity, settings key,
                // live histogram, trend) stays fully enforced.
                let acceptedThisArm = false;
                const revalidate = (): boolean =>
                    state.subscribed &&
                    state.lastArmedAt === qualifiedAtMs &&
                    (acceptedThisArm || state.runtime.stepIndex === 0) &&
                    stepIndexSignalSettingsKey(settingsRef.current) === signalSettingsKey &&
                    computeRiseFallPercentages(state.quotes, windowRef.current ?? 0) !== null &&
                    stepIndexTrendAllows(settingsRef.current, state.trendState, state.bbState);
                const signal = {
                    symbol: state.symbol,
                    displayName: state.displayName,
                    side: evaluation.side,
                    percent: evaluation.percent,
                    signalKey: `step_index_hedging:${state.symbol}:${qualifiedAtMs}`,
                    qualifiedAtMs,
                    revalidate,
                };
                state.lastArmedAt = signal.qualifiedAtMs;
                state.lastArmedLabel = `${evaluation.side === 'fall' ? 'FALL' : 'RISE'} ${evaluation.percent.toFixed(1)}%`;
                // AUTO EXECUTE executes through the bridge (which re-verifies
                // both toggles) and resets the machine — one execution per
                // qualifying event, the next one needs a fresh complete
                // sequence. Monitor-only keeps the completed signal latched
                // as SIGNAL (informational) until the monitor restarts or
                // the signal definition changes.
                if (rowSettings.autoExecute) {
                    // ACCEPTED → this qualification cycle's execution is
                    // initiated: the market enters the post-execution cycle
                    // lock (a new signal there needs a drop below the
                    // initial threshold plus a full re-qualification, or a
                    // reach of the second momentum threshold). REFUSED →
                    // nothing executed, so the machine simply resets and the
                    // market re-qualifies with a fresh sequence.
                    // Set SYNCHRONOUSLY (before any setTimeout(0) gated
                    // execution can run) so revalidate() accepts the very
                    // lock state this acceptance just entered.
                    const accepted = bridgeRef.current?.armSignal(signal) === true;
                    acceptedThisArm = accepted;
                    if (accepted) {
                        state.runtime = enterStepIndexPostExecutionLock();
                        cycleLocksRef.current.lock(state.symbol);
                    } else {
                        state.runtime = resetStepIndexMarketRuntime();
                    }
                }
            }
            schedulePublish();
        };

        const appendQuote = (state: TMarketMonitorState, quote: number) => {
            state.quotes.push(quote);
            const needed = Math.min(TICK_HISTORY_FETCH_MAX, (windowRef.current ?? 0) + 1);
            if (needed > 0 && state.quotes.length > needed) {
                state.quotes.splice(0, state.quotes.length - needed);
            }
        };

        const subscribeMarket = async (symbol: string, displayName: string) => {
            if (!active || !api_base?.api) return;
            const existing = states.get(symbol);
            if (existing?.subscribed) return;
            const state: TMarketMonitorState = existing ?? {
                symbol,
                displayName,
                quotes: [],
                // A monitor/subscription restart must never release a
                // qualification cycle that already executed.
                runtime: cycleLocksRef.current.isLocked(symbol)
                    ? enterStepIndexPostExecutionLock()
                    : createStepIndexMarketRuntime(),
                trendState: 'unknown',
                trendCandleKey: '',
                trendCandles: [],
                trendNextRefreshEpoch: 0,
                trendFetchInFlight: false,
                bbState: 'unknown',
                bbCandleKey: '',
                bbCandles: [],
                bbNextRefreshEpoch: 0,
                bbFetchInFlight: false,
                subscribed: false,
                lastAttemptAtEpochMs: 0,
                subscriptionId: null,
                messageSubscription: null,
                lastArmedAt: null,
                lastArmedLabel: null,
            };
            states.set(symbol, state);
            state.displayName = displayName;
            state.lastAttemptAtEpochMs = Date.now();

            try {
                const windowTicksNow = windowRef.current;
                if (windowTicksNow === null) return;
                // Step 1: tick history seed for the configured confirmation window
                // (small request — no rate pressure; live ticks fill the rest).
                const historyResponse: any = await api_base.api.send({
                    ticks_history: symbol,
                    end: 'latest',
                    style: 'ticks',
                    count: Math.min(TICK_HISTORY_FETCH_MAX, windowTicksNow + 1),
                    adjust_start_time: 1,
                });
                if (!active) return;
                if (historyResponse?.error) return;
                const prices: number[] = (historyResponse?.history?.prices ?? []).map((price: unknown) =>
                    Number(price)
                );
                state.quotes = prices.filter(price => Number.isFinite(price));

                // Step 2: live tick subscription on the shared WebSocket.
                const subscriptionResponse: any = await api_base.api.send({ ticks: symbol, subscribe: 1 });
                const subscriptionId: string | null = subscriptionResponse?.subscription?.id ?? null;
                if (!active || subscriptionResponse?.error) {
                    if (subscriptionId && api_base?.api) {
                        try {
                            api_base.api.send({ forget: subscriptionId });
                        } catch {
                            /* best-effort */
                        }
                    }
                    return;
                }
                state.subscriptionId = subscriptionId;
                state.subscribed = true;

                if (subscriptionResponse?.tick?.quote !== undefined) {
                    appendQuote(state, Number(subscriptionResponse.tick.quote));
                }

                state.messageSubscription =
                    api_base.api.onMessage?.()?.subscribe(({ data }: { data: any }) => {
                        if (!active) return;
                        if (data?.msg_type !== 'tick' || data?.tick?.symbol !== state.symbol) return;
                        if (state.subscriptionId && data?.subscription?.id !== state.subscriptionId) return;
                        const quote = Number(data.tick?.quote);
                        if (!Number.isFinite(quote)) return;
                        appendQuote(state, quote);
                        evaluateMarket(state);
                    }) ?? null;

                evaluateMarket(state);
            } catch {
                // One unavailable market must never stop the other monitors.
                // Its subscription is retried on the slow cadence below.
            }
        };

        // Initial sampling — all selected markets, batched (same discipline
        // as the lab's other scanners; one shared WebSocket, no new sockets).
        const startMonitoring = async () => {
            const marketInfo = new Map(discoveredInfoRef.current.map(entry => [entry.symbol, entry.displayName]));
            for (let index = 0; index < symbols.length && active; index += SAMPLE_BATCH_CONCURRENCY) {
                await Promise.all(
                    symbols
                        .slice(index, index + SAMPLE_BATCH_CONCURRENCY)
                        .map(symbol => subscribeMarket(symbol, marketInfo.get(symbol) || symbol))
                );
            }
            schedulePublish();
        };

        // Slow safety net: ONLY a market whose subscription attempt failed
        // (or was lost) is retried here. Qualified/unqualified state never
        // triggers an unsubscription — there are NO rescan cycles.
        const retryInterval = setInterval(() => {
            if (!active) return;
            const now = Date.now();
            states.forEach(state => {
                if (state.subscribed) return;
                if (now - state.lastAttemptAtEpochMs < SUBSCRIBE_RETRY_MS) return;
                void subscribeMarket(state.symbol, state.displayName);
            });
        }, SUBSCRIBE_RETRY_MS);

        void startMonitoring();

        // Registered so a signal-definition change (threshold / sequence /
        // mode / side) can invalidate every machine without restarting the
        // monitors or the subscriptions.
        signalResetRef.current = () => {
            states.forEach(state => {
                // A signal-definition change re-qualifies every market under
                // the new definition — but never releases a post-execution
                // cycle lock (the lock releases only on the genuine fresh-
                // qualification conditions, evaluated under the NEW
                // definition).
                state.runtime = resetStepIndexMarketRuntime(state.runtime);
            });
            schedulePublish();
        };

        return () => {
            active = false;
            signalResetRef.current = null;
            if (publishTimer) {
                clearTimeout(publishTimer);
                publishTimer = null;
            }
            clearInterval(retryInterval);
            states.forEach(state => {
                state.messageSubscription?.unsubscribe?.();
                state.messageSubscription = null;
                if (state.subscriptionId && api_base?.api) {
                    try {
                        api_base.api.send({ forget: state.subscriptionId });
                    } catch {
                        /* best-effort */
                    }
                }
                state.subscriptionId = null;
                state.subscribed = false;
                state.quotes = [];
            });
            states.clear();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.enabled, selectedSymbolsKey, discoveredKey, windowReady, bridgeReady]);

    // Signal-definition changes reset every market's machine (see the
    // signalDefinitionKey note above) — qualification, ranking and
    // execution eligibility then update dynamically under the new
    // settings. The mount is skipped (nothing to invalidate yet).
    useEffect(() => {
        if (firstSignalDefinitionRef.current) {
            firstSignalDefinitionRef.current = false;
            return;
        }
        signalResetRef.current?.();
    }, [signalDefinitionKey]);

    // Status line.
    useEffect(() => {
        if (!settings.enabled) {
            setStatusText('OFF');
            return;
        }
        const readyCount = rows.filter(row => row.qualification === 'ready').length;
        const sequenceCount = rows.filter(row => row.qualification === 'threshold').length;
        const liveCount = rows.filter(row => row.subscribed).length;
        setStatusText(
            `MONITORING · ${liveCount} live · ${sequenceCount} in sequence · ${readyCount} ready` +
                (runActive ? ' · run active' : '')
        );
    }, [rows, settings.enabled, runActive]);

    // ── Settings helpers ──
    const patchMarkets = (symbol: string, monitored: boolean) => {
        onSettingsChange({ markets: { ...settings.markets, [symbol]: monitored } });
    };
    const selectAllMarkets = (monitored: boolean) => {
        const next: Record<string, boolean> = { ...settings.markets };
        discovered.forEach(entry => {
            next[entry.symbol] = monitored;
        });
        onSettingsChange({ markets: next });
    };
    const addSequenceStep = (step: TStepIndexSequenceStep) => {
        if (settings.sequenceSteps.length >= STEP_INDEX_SEQUENCE_MAX_STEPS) return;
        onSettingsChange({ sequenceSteps: [...settings.sequenceSteps, step] });
    };
    // Repeat-count controls on a consecutive same-type run: "+" extends
    // the run by one identical step, "−" shrinks it (a run of one is
    // removed entirely). The threshold step is fixed and never editable.
    const incrementSequenceGroup = (group: TStepIndexSequenceGroup) => {
        if (settings.sequenceSteps.length >= STEP_INDEX_SEQUENCE_MAX_STEPS) return;
        const next = [...settings.sequenceSteps];
        next.splice(group.startIndex + group.count, 0, group.type);
        onSettingsChange({ sequenceSteps: next });
    };
    const decrementSequenceGroup = (group: TStepIndexSequenceGroup) => {
        if (group.count <= 1) {
            onSettingsChange({
                sequenceSteps: settings.sequenceSteps.filter(
                    (_, entryIndex) => entryIndex < group.startIndex || entryIndex >= group.startIndex + group.count
                ),
            });
            return;
        }
        const next = [...settings.sequenceSteps];
        next.splice(group.startIndex + group.count - 1, 1);
        onSettingsChange({ sequenceSteps: next });
    };

    const selectedCount = discovered.filter(entry => settings.markets[entry.symbol] !== false).length;
    const topRow = rows[0] ?? null;
    const subtitle = !settings.enabled
        ? 'OFF — enable to monitor step index markets'
        : topRow
          ? `${statusText} · Top: ${topRow.displayName} ${topRow.percent !== null ? `${topRow.percent.toFixed(1)}%` : '…'}`
          : statusText;

    const windowStatusLabel =
        confirmationResolution.kind === 'window'
            ? windowPreference.mode === 'custom'
                ? `Confirmation window: your configured ${confirmationWindow} ticks`
                : 'Confirmation window: DEFAULT (the configured source)'
            : confirmationResolution.kind === 'loading'
              ? 'Confirmation window: loading configuration…'
              : 'Confirmation window: configuration unavailable';

    const sequenceMaxed = settings.sequenceSteps.length >= STEP_INDEX_SEQUENCE_MAX_STEPS;

    return (
        <CollapsibleCard
            title='Step Index Hedging Automation'
            subtitle={subtitle}
            defaultOpen={false}
            persistenceKey='digit_trading_lab_step_index_hedging_open'
        >
            <div className='dtl__mm-body'>
                <HintsBehindQuestion>
                {/* Master toggle — DISABLED by default; MONITOR-ONLY. Trades
                    require the separate Auto Execute toggle as well. */}
                <div className='dtl__step-hedging-toolbar'>
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Enable Automation
                                </Text>
                                <QuestionHint
                                    label='Enable Automation'
                                    text='Monitor only — watches your selected step index markets and ranks them by qualifying percentage.'
                                />
                            </span>
                        </div>
                        <ToggleSwitch
                            id='dtl-step-hedging-enabled'
                            name='Step Index Hedging Automation'
                            is_enabled={settings.enabled}
                            handleToggle={() => onSettingsChange({ enabled: !settings.enabled })}
                        />
                    </div>
                    <button
                        type='button'
                        className='dtl__step-hedging-help-toggle'
                        aria-label='How this automation works'
                        aria-expanded={helpOpen}
                        onClick={() => setHelpOpen(open => !open)}
                    >
                        ?
                    </button>
                </div>

                {helpOpen && (
                    <div className='dtl__step-hedging-help'>
                        <Text size='xxs' color='general'>
                            <strong>How it works</strong> — every selected step index market (100–500) is monitored
                            independently on the shared connection, live, with no rescan cycles. Markets are ranked by
                            their qualifying percentage, highest first.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Toggles</strong> — Enable Automation is monitor-only. Auto Execute starts and runs
                            trades by itself (no Start button). A trade happens only when BOTH are on AND the full
                            confirmation sequence is satisfied.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Confirmation steps (explicit types)</strong> — 1) THRESHOLD REACHED: the qualifying
                            percentage (hedging: RISE or FALL, whichever is higher; one-sided: your chosen side) reaches
                            your threshold %. 2) DECLINE: one strict drop of that percentage — while it rises or stays
                            flat, the bot keeps waiting. 3) RETEST: the percentage comes back to (or above) your
                            threshold %. Use − / + on each step to set how many times it repeats (consecutive declines,
                            several retests) and the buttons to add further steps in any valid order — e.g. Threshold →
                            1 decline → 1 retest → 1 decline, or Threshold → 2 declines → 1 retest, or Threshold → 1
                            decline → 3 retests → 1 decline. A trade runs only after EVERY step is complete; the default
                            stays Threshold → 1 decline, and reaching the threshold never trades immediately.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Trend filter</strong> — qualifies the market FIRST: while the filter fails
                            (consolidating or no clear trend) the market is not allowed into the confirmation sequence
                            at all — no step progresses and nothing can arm. A clear uptrend (bullish moving average)
                            or downtrend (bearish moving average) lets the confirmation run. Default 5-minute candles;
                            timeframe, direction, period editable; the filter can be disabled. In one-sided mode you
                            can require the exact direction.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Bollinger Band filter</strong> — one extra indicator filter next to the moving
                            average, OFF by default. Like the trend filter it gates the confirmation itself: while it
                            fails (with the MA, or alone when the MA filter is off) the market never enters the
                            confirmation sequence. When enabled, a market qualifies only while its Bollinger Bands
                            agree with the trend: a bullish MA needs the last closed candle&apos;s close ABOVE the
                            upper band (strong uptrend) and a bearish MA needs it BELOW the lower band (strong
                            downtrend) — a close between the bands never qualifies. With the MA trend filter off the
                            filter works independently and its own breakout must match the required direction. It runs
                            on its own timeframe (default 1 minute) with the Advanced Candle Master defaults — period
                            10, deviation 0.900, applied to Close — and every value is editable, including the
                            flexible upper/lower band references: each directional reading can be anchored to any
                            combination of the Advanced Candle Master band family (Upper, Middle or Lower — e.g.
                            Middle/Middle grades a middle-band cross; the strict Upper/Lower breakout stays the
                            default). Each market&apos;s live band state shows in the ranking&apos;s trend column.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Money management</strong> — executions reuse the lab&apos;s existing
                            money-management settings and pipeline exactly (per-leg stakes for the hedge, your stake/MM
                            settings, session Take Profit, Stop Loss and trade limits). Nothing new is invented here.
                            One qualified signal runs the Trades per Signal immediate trades (default 1): if a trade
                            WINS, the cycle ends immediately and monitoring continues for the next valid signal; if a
                            trade LOSES, up to Recovery Attempts immediate recoveries run on the SAME market with the
                            same money-management rules; after those settle — win or lose — the bot returns to market
                            analysis and waits for a fresh qualifying signal. It never switches markets during recovery
                            and never exceeds the configured limits.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Post-execution cycle lock</strong> — after a market EXECUTES, the same qualification
                            cycle can never execute again there, no matter how long the percentage stays above the
                            initial threshold. A new signal on that market requires either (1) the percentage dropping
                            below the initial threshold — a genuinely fresh cycle where the full configured sequence
                            must pass again — or (2) momentum continuing (never dropping below the initial threshold)
                            until the Second Threshold (default 83%) is reached — from THAT exact level the configured
                            confirmation steps run immediately: the default one (or user-configured) decline(s) count
                            from the second threshold itself and any configured retest returns to the second
                            threshold, never to the initial one. The lock survives market-set and subscription changes
                            and settings edits; turning Enable Automation off (a full session stop) releases every
                            lock. Other markets keep qualifying and trading normally.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Fresh signals only</strong> — before any purchase the bot re-validates the signal
                            against the live data and skips it if the market moved on (stale signals never execute).
                            When several markets qualify, the highest-ranked one executes first. Changing the threshold,
                            sequence, mode or direction resets every market so qualification, ranking and eligibility
                            follow the new settings immediately.
                        </Text>
                        <Text size='xxs' color='general'>
                            <strong>Rows</strong> — READY: the full sequence is done, the trend filter passed and the
                            signal has not fired yet (executable). SIGNAL: a complete sequence already fired here
                            (informational). COOLDOWN: this market already executed its qualification cycle and cannot
                            execute again until it drops below the initial threshold and fully re-qualifies, or reaches
                            the second momentum threshold. STEP a/b: the sequence is in progress. WATCHING: below the
                            threshold. WAIT: live data not flowing yet (retried automatically). Your chart-selected
                            market is monitored like every other selected market. The confirmation window is shared with
                            the Rise/Fall Histogram card&apos;s CONFIRMATION section — the automation analyses exactly
                            what you see there.
                        </Text>
                    </div>
                )}

                {settings.enabled && (
                    <>
                        <div className='dtl__mm-row'>
                            <DropdownField
                                label='Execution Mode'
                                hint='Hedging buys BOTH sides (Rise + Fall) with per-leg money management. One-sided buys only the chosen direction.'
                                value={settings.executionMode}
                                options={[
                                    { value: 'hedging', label: 'Hedging (Rise + Fall)' },
                                    { value: 'one_sided', label: 'One-sided (chosen direction)' },
                                ]}
                                onChange={value =>
                                    onSettingsChange({ executionMode: value === 'one_sided' ? 'one_sided' : 'hedging' })
                                }
                            />
                            {settings.executionMode === 'one_sided' && (
                                <DropdownField
                                    label='Trade Direction'
                                    hint='The chosen side must complete the confirmation sequence before this direction is purchased.'
                                    value={settings.side}
                                    options={[
                                        { value: 'rise', label: 'Rise' },
                                        { value: 'fall', label: 'Fall' },
                                    ]}
                                    onChange={value => onSettingsChange({ side: value === 'fall' ? 'fall' : 'rise' })}
                                />
                            )}
                            <NumberField
                                label='Threshold %'
                                hint='The confirmation percentage that starts the sequence. Default 73 (editable 50–100).'
                                value={settings.thresholdPercent}
                                onChange={value => {
                                    const next =
                                        Math.round(
                                            Math.min(
                                                STEP_INDEX_HEDGING_THRESHOLD_MAX,
                                                Math.max(STEP_INDEX_HEDGING_THRESHOLD_MIN, value)
                                            ) * 10
                                        ) / 10;
                                    // The second (momentum) threshold never
                                    // sits below the initial one.
                                    onSettingsChange({
                                        thresholdPercent: next,
                                        secondThresholdPercent: Math.max(next, settings.secondThresholdPercent),
                                    });
                                }}
                                min={STEP_INDEX_HEDGING_THRESHOLD_MIN}
                                max={STEP_INDEX_HEDGING_THRESHOLD_MAX}
                                step={0.5}
                                suffix='%'
                            />
                            <NumberField
                                label='Second Threshold %'
                                hint='Post-execution momentum re-qualification: after a market executes, a new signal there needs either a drop below the initial threshold and a full fresh qualification, or — if momentum continues — reaching THIS exact level. From it the configured declines count immediately and any retest returns to THIS level, never the initial threshold. Default 83 (never below the initial threshold).'
                                value={settings.secondThresholdPercent}
                                onChange={value =>
                                    onSettingsChange({
                                        secondThresholdPercent:
                                            Math.round(
                                                Math.min(
                                                    STEP_INDEX_HEDGING_SECOND_THRESHOLD_MAX,
                                                    Math.max(settings.thresholdPercent, value)
                                                ) * 10
                                            ) / 10,
                                    })
                                }
                                min={settings.thresholdPercent}
                                max={STEP_INDEX_HEDGING_SECOND_THRESHOLD_MAX}
                                step={0.5}
                                suffix='%'
                            />
                        </div>

                        {/* Confirmation sequence — explicit step types, each
                            with its own repeat count (− / +), in any valid
                            order. Default: threshold → one decline. */}
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Confirmation Sequence
                                    </Text>
                                    <QuestionHint
                                        label='Confirmation Sequence'
                                        text={`${describeStepIndexSequence(settings.sequenceSteps, settings.thresholdPercent)} — a trade only runs after every step is complete.`}
                                    />
                                </span>
                            </div>
                        </div>
                        <div className='dtl__step-hedging-sequence'>
                            {groupStepIndexSequenceSteps(settings.sequenceSteps).map((group, groupIndex) => (
                                <span
                                    key={`${group.type}-${group.startIndex}`}
                                    className={classNames('dtl__step-hedging-seq-chip', {
                                        'dtl__step-hedging-seq-chip--fixed':
                                            groupIndex === 0 && group.type === 'threshold',
                                    })}
                                >
                                    <span className='dtl__step-hedging-seq-index'>{groupIndex + 1}</span>
                                    {group.type === 'threshold' && groupIndex === 0
                                        ? `Threshold ≥ ${settings.thresholdPercent}%`
                                        : `${SEQUENCE_STEP_LABELS[group.type]}${group.count > 1 ? ` ×${group.count}` : ''}`}
                                    {!(groupIndex === 0 && group.type === 'threshold') && (
                                        <>
                                            <button
                                                type='button'
                                                className='dtl__step-hedging-seq-remove'
                                                aria-label={`Remove one ${SEQUENCE_STEP_LABELS[group.type].toLowerCase()} step`}
                                                onClick={() => decrementSequenceGroup(group)}
                                            >
                                                −
                                            </button>
                                            <button
                                                type='button'
                                                className='dtl__step-hedging-seq-remove'
                                                aria-label={`Add one ${SEQUENCE_STEP_LABELS[group.type].toLowerCase()} step`}
                                                disabled={sequenceMaxed}
                                                onClick={() => incrementSequenceGroup(group)}
                                            >
                                                +
                                            </button>
                                        </>
                                    )}
                                </span>
                            ))}
                        </div>
                        <div className='dtl__matches-scanner-toggles'>
                            <button
                                type='button'
                                className='dtl__mm-input dtl__step-hedging-market-action'
                                disabled={sequenceMaxed}
                                onClick={() => addSequenceStep('decline')}
                            >
                                + Decline
                            </button>
                            <button
                                type='button'
                                className='dtl__mm-input dtl__step-hedging-market-action'
                                disabled={sequenceMaxed}
                                onClick={() => addSequenceStep('retest')}
                            >
                                + Retest
                            </button>
                            <button
                                type='button'
                                className='dtl__mm-input dtl__step-hedging-market-action'
                                onClick={() => onSettingsChange({ sequenceSteps: createDefaultStepIndexSequence() })}
                            >
                                Reset to default
                            </button>
                        </div>

                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <Text size='xs' color='prominent'>
                                    Trend filter
                                </Text>
                            </div>
                            <ToggleSwitch
                                id='dtl-step-hedging-trend'
                                name='Trend filter'
                                is_enabled={settings.trendEnabled}
                                handleToggle={() => onSettingsChange({ trendEnabled: !settings.trendEnabled })}
                            />
                        </div>
                        {settings.trendEnabled && (
                            <div className='dtl__mm-row'>
                                <DropdownField
                                    label='Candle Timeframe'
                                    hint='Candles used for the moving-average trend. Default 5 minutes.'
                                    value={settings.trendTimeframe}
                                    options={STEP_INDEX_TREND_TIMEFRAME_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            trendTimeframe: value as TStepIndexHedgingSettings['trendTimeframe'],
                                        })
                                    }
                                />
                                <DropdownField
                                    label='Required Trend'
                                    hint='Hedging default: a clear trend in either direction. One-sided trading can require the exact direction.'
                                    value={settings.trendDirection}
                                    options={[
                                        { value: 'any', label: 'Either (clear trend)' },
                                        { value: 'bullish', label: 'Bullish only' },
                                        { value: 'bearish', label: 'Bearish only' },
                                    ]}
                                    onChange={value =>
                                        onSettingsChange({
                                            trendDirection: value === 'bullish' || value === 'bearish' ? value : 'any',
                                        })
                                    }
                                />
                                <NumberField
                                    label='MA Period'
                                    hint='Moving-average period for the trend. Default 14 (editable 2–200).'
                                    value={settings.trendMaPeriod}
                                    onChange={value =>
                                        onSettingsChange({
                                            trendMaPeriod: Math.round(
                                                Math.min(
                                                    STEP_INDEX_HEDGING_MA_PERIOD_MAX,
                                                    Math.max(STEP_INDEX_HEDGING_MA_PERIOD_MIN, value)
                                                )
                                            ),
                                        })
                                    }
                                    min={STEP_INDEX_HEDGING_MA_PERIOD_MIN}
                                    max={STEP_INDEX_HEDGING_MA_PERIOD_MAX}
                                    step={1}
                                />
                            </div>
                        )}

                        {/* Bollinger Band filter — ONE extra indicator
                            filter alongside the moving average. OFF by
                            default; works independently when the MA trend
                            filter is off, or in agreement with it when both
                            are on (the Advanced Candle Master configuration). */}
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Bollinger Band Filter
                                    </Text>
                                    <QuestionHint
                                        label='Bollinger Band Filter'
                                        text='One extra indicator filter alongside the moving average — OFF by default. When enabled, a market qualifies only while its Bollinger Bands agree with the trend: a bullish MA needs the last closed candle close ABOVE the upper band (strong uptrend) and a bearish MA needs it BELOW the lower band (strong downtrend) — a close between the bands never qualifies. With the MA trend filter off it works independently: its own breakout must match the required direction. Runs on its own timeframe (default 1 minute) with Advanced Candle Master defaults — period 10, deviation 0.900, applied to Close — every value editable, including the flexible upper/lower band references: each directional reading can anchor to any combination of the Advanced Candle Master band family (Upper, Middle or Lower).'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-step-hedging-bb'
                                name='Bollinger Band Filter'
                                is_enabled={settings.bbFilterEnabled}
                                handleToggle={() => onSettingsChange({ bbFilterEnabled: !settings.bbFilterEnabled })}
                            />
                        </div>
                        {settings.bbFilterEnabled && (
                            <div className='dtl__mm-row'>
                                <DropdownField
                                    label='BB Timeframe'
                                    hint="The Bollinger Band filter's own candle timeframe — independent of the trend timeframe. Default 1 minute."
                                    value={settings.bbFilterTimeframe}
                                    options={STEP_INDEX_TREND_TIMEFRAME_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterTimeframe: value as TStepIndexHedgingSettings['bbFilterTimeframe'],
                                        })
                                    }
                                />
                                <NumberField
                                    label='BB Period'
                                    hint='Bollinger Bands SMA window. Advanced Candle Master default 10 (editable 2–200).'
                                    value={settings.bbFilterPeriod}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterPeriod: Math.round(
                                                Math.min(
                                                    STEP_INDEX_HEDGING_BB_PERIOD_MAX,
                                                    Math.max(STEP_INDEX_HEDGING_BB_PERIOD_MIN, value)
                                                )
                                            ),
                                        })
                                    }
                                    min={STEP_INDEX_HEDGING_BB_PERIOD_MIN}
                                    max={STEP_INDEX_HEDGING_BB_PERIOD_MAX}
                                    step={1}
                                />
                                <NumberField
                                    label='BB Deviation'
                                    hint='Band width in standard deviations. Advanced Candle Master default 0.900 (editable 0.1–10).'
                                    value={settings.bbFilterDeviation}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterDeviation: Math.min(
                                                STEP_INDEX_HEDGING_BB_DEVIATION_MAX,
                                                Math.max(STEP_INDEX_HEDGING_BB_DEVIATION_MIN, value)
                                            ),
                                        })
                                    }
                                    min={STEP_INDEX_HEDGING_BB_DEVIATION_MIN}
                                    max={STEP_INDEX_HEDGING_BB_DEVIATION_MAX}
                                    step={0.1}
                                />
                                <DropdownField
                                    label='BB Apply To'
                                    hint="Price the bands are applied to. Advanced Candle Master default Close. The breakout comparison always uses the last closed candle."
                                    value={settings.bbFilterAppliedPrice}
                                    options={STEP_INDEX_BB_APPLIED_PRICE_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterAppliedPrice: value as TStepIndexHedgingSettings['bbFilterAppliedPrice'],
                                        })
                                    }
                                />
                                <DropdownField
                                    label='BB Upper Band'
                                    hint="The band the last-closed candle's applied price must break ABOVE for a bullish (strong uptrend) reading. Advanced Candle Master default: the strict Upper-band breakout — the Middle or Lower band relaxes the bullish qualification."
                                    value={settings.bbFilterUpperBandReference}
                                    options={STEP_INDEX_BB_UPPER_BAND_REFERENCE_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterUpperBandReference:
                                                value as TStepIndexHedgingSettings['bbFilterUpperBandReference'],
                                        })
                                    }
                                />
                                <DropdownField
                                    label='BB Lower Band'
                                    hint="The band the last-closed candle's applied price must break BELOW for a bearish (strong downtrend) reading. Advanced Candle Master default: the strict Lower-band breakdown — the Middle or Upper band relaxes the bearish qualification."
                                    value={settings.bbFilterLowerBandReference}
                                    options={STEP_INDEX_BB_LOWER_BAND_REFERENCE_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            bbFilterLowerBandReference:
                                                value as TStepIndexHedgingSettings['bbFilterLowerBandReference'],
                                        })
                                    }
                                />
                            </div>
                        )}

                        {/* Money management — the application-wide settings
                            and pipeline are reused exactly; the automation
                            adds only the configurable execution counts (see
                            the ? help). */}

                        {/* Execution counts — how many immediate trades one
                            qualified signal runs, and how many immediate
                            recovery attempts follow a loss. Stakes always
                            come from the application-wide money management
                            through the existing pipeline. */}
                        <div className='dtl__mm-row'>
                            <NumberField
                                label='Trades per Signal'
                                hint='Immediate trades executed on the qualified market per signal. Default 1 (editable 1–10). A win ends the cycle before the remaining trades run.'
                                value={settings.tradesPerSignal}
                                onChange={value =>
                                    onSettingsChange({
                                        tradesPerSignal: Math.round(
                                            Math.min(STEP_INDEX_TRADES_PER_SIGNAL_MAX, Math.max(1, value))
                                        ),
                                    })
                                }
                                min={1}
                                max={STEP_INDEX_TRADES_PER_SIGNAL_MAX}
                                step={1}
                            />
                            <NumberField
                                label='Recovery Attempts'
                                hint='Immediate recovery attempts on the SAME market after a loss. Default 1 (editable 0–10; 0 disables). Stakes follow your existing money management.'
                                value={settings.recoveryAttempts}
                                onChange={value =>
                                    onSettingsChange({
                                        recoveryAttempts: Math.round(
                                            Math.min(STEP_INDEX_RECOVERY_ATTEMPTS_MAX, Math.max(0, value))
                                        ),
                                    })
                                }
                                min={0}
                                max={STEP_INDEX_RECOVERY_ATTEMPTS_MAX}
                                step={1}
                            />
                        </div>

                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Auto Execute
                                    </Text>
                                    <QuestionHint
                                        label='Auto Execute'
                                        text='Trades run only when BOTH this toggle and Enable Automation are on, and only after the full confirmation sequence is satisfied — no Start button needed.'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-step-hedging-auto-execute'
                                name='Auto Execute'
                                is_enabled={settings.autoExecute}
                                handleToggle={() => onSettingsChange({ autoExecute: !settings.autoExecute })}
                            />
                        </div>

                        <div className='dtl__mm-row'>
                            <div className='dtl__mm-field'>
                                {/* Confirmation window — SHARED with the Rise/Fall
                                    Histogram card's CONFIRMATION section (same
                                    preference). The automation always analyses the
                                    exact histogram the user sees. */}
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='less-prominent'>
                                        Confirmation Window
                                    </Text>
                                    <QuestionHint
                                        label='Confirmation Window'
                                        text={`${windowStatusLabel} — shared with the CONFIRMATION section of the Rise/Fall Histogram card.`}
                                    />
                                </span>
                                <div className='dtl__histogram-window-control'>
                                    <span className='dtl__histogram-window-select-wrap'>
                                        <select
                                            className='dtl__histogram-window-select'
                                            value={windowPreference.mode}
                                            aria-label='Confirmation tick source'
                                            onChange={event =>
                                                setWindowMode(event.target.value === 'custom' ? 'custom' : 'default')
                                            }
                                        >
                                            <option value='default'>DEFAULT</option>
                                            <option value='custom'>CUSTOM</option>
                                        </select>
                                        <Icon icon='IcChevronDown' className='dtl__histogram-window-select-chevron' />
                                    </span>
                                    {windowPreference.mode === 'custom' ? (
                                        <React.Fragment>
                                            <input
                                                type='number'
                                                className='dtl__histogram-window-input'
                                                value={
                                                    windowPreference.ticks === undefined
                                                        ? ''
                                                        : String(windowPreference.ticks)
                                                }
                                                min={1}
                                                aria-label='Custom confirmation ticks'
                                                onChange={event => {
                                                    const parsed = parseInt(event.target.value, 10);
                                                    if (!Number.isNaN(parsed)) setWindowCustomTicks(parsed);
                                                }}
                                            />
                                            <span className='dtl__histogram-confirmation-suffix'>ticks</span>
                                        </React.Fragment>
                                    ) : null}
                                </div>
                            </div>
                        </div>

                        {/* Markets to monitor — only the selected step index
                            markets are analysed, each independently. */}
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Markets to Monitor
                                    </Text>
                                    <QuestionHint
                                        label='Markets to Monitor'
                                        text={
                                            discovered.length
                                                ? `Only the selected step index markets are analysed (${selectedCount} of ${discovered.length} selected). Each market is monitored independently on the shared connection — no rescan cycles.`
                                                : 'Discovering step index markets…'
                                        }
                                    />
                                </span>
                            </div>
                            {discovered.length > 0 && (
                                <div className='dtl__matches-scanner-toggles'>
                                    <button
                                        type='button'
                                        className='dtl__mm-input dtl__step-hedging-market-action'
                                        onClick={() => selectAllMarkets(true)}
                                    >
                                        Select all
                                    </button>
                                    <button
                                        type='button'
                                        className='dtl__mm-input dtl__step-hedging-market-action'
                                        onClick={() => selectAllMarkets(false)}
                                    >
                                        Clear
                                    </button>
                                </div>
                            )}
                        </div>
                        {discovered.length > 0 && (
                            <div className='dtl__step-hedging-markets'>
                                {discovered.map(entry => (
                                    <label
                                        key={entry.symbol}
                                        className='dtl__strategy-auto-toggle dtl__step-hedging-market'
                                    >
                                        <input
                                            type='checkbox'
                                            checked={settings.markets[entry.symbol] !== false}
                                            onChange={event => patchMarkets(entry.symbol, event.target.checked)}
                                        />
                                        <Text size='xxs' color='prominent'>
                                            {entry.displayName}
                                        </Text>
                                    </label>
                                ))}
                            </div>
                        )}

                        {/* Ranked market list — highest qualifying percentage
                            first, from actual live data. */}
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Live Ranking
                                    </Text>
                                    <QuestionHint
                                        label='Live Ranking'
                                        text={describeStepIndexHedgingSettings(settings)}
                                    />
                                </span>
                            </div>
                        </div>
                        <div className='dtl__step-hedging-rows'>
                            {rows.length === 0 ? (
                                <Text size='xxs' color='less-prominent'>
                                    Waiting for live data…
                                </Text>
                            ) : (
                                rows.map((row, index) => (
                                    <div
                                        key={row.symbol}
                                        className={classNames('dtl__step-hedging-row', {
                                            'dtl__step-hedging-row--top': index === 0,
                                            'dtl__step-hedging-row--ready': row.qualification === 'ready',
                                            'dtl__step-hedging-row--signal': row.qualification === 'signal',
                                            'dtl__step-hedging-row--cooldown': row.qualification === 'cooldown',
                                        })}
                                    >
                                        <span className='dtl__step-hedging-row-rank'>{index + 1}</span>
                                        <span className='dtl__step-hedging-row-name'>{row.displayName}</span>
                                        <span className='dtl__step-hedging-row-percent'>
                                            {row.percent !== null ? `${row.percent.toFixed(1)}%` : '—'}
                                        </span>
                                        <span className='dtl__step-hedging-row-side'>
                                            {row.side ? row.side.toUpperCase() : '—'}
                                        </span>
                                        <span
                                            className={classNames('dtl__step-hedging-row-status', {
                                                'dtl__step-hedging-row-status--ready': row.qualification === 'ready',
                                                'dtl__step-hedging-row-status--threshold':
                                                    row.qualification === 'threshold',
                                                'dtl__step-hedging-row-status--signal': row.qualification === 'signal',
                                                'dtl__step-hedging-row-status--cooldown':
                                                    row.qualification === 'cooldown',
                                            })}
                                        >
                                            {statusLabelFor(row)}
                                        </span>
                                        <span className='dtl__step-hedging-row-trend'>
                                            {trendLabelFor(row.trendState)}
                                            {settings.bbFilterEnabled ? ` · ${bbLabelFor(row.bbState)}` : ''}
                                        </span>
                                        <span className='dtl__step-hedging-row-live'>
                                            {row.subscribed ? 'LIVE' : 'WAIT'}
                                        </span>
                                    </div>
                                ))
                            )}
                        </div>
                    </>
                )}
                </HintsBehindQuestion>
            </div>
        </CollapsibleCard>
    );
};

export default StepIndexHedgingAutomationCard;

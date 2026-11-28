// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER/UNDER AUTO MARKET MONITOR CARD
//
// A standalone, MONITOR-ONLY card in the Over/Under CONTRACT view — the
// lab's own movable card directly below Trade Settings (its own card id
// in the card-reorder registry). It watches every market group and
// market the lab's scanners support (Continuous Indices, 1s Indices,
// Daily Reset Indices, Jump Indices — all selected by default) using
// the EXISTING digit-distribution pipeline
// (OverUnderDistributionSnapshot via
// createOverUnderDistributionFromCounts + appendOverUnderDigit) and the
// EXISTING tick subscription logic (one ticks_history seed + one live
// ticks subscription per market on the shared WebSocket, batched,
// forgotten on cleanup — the exact Over/Under scanner conventions).
//
// Qualification is strictly threshold-based (default 9.9%): Strong Over =
// digits 0–3 EACH strictly below the threshold; Strong Under = digits 6–9
// EACH strictly below; Both = both hold. Digit 4 (Over) / digit 5 (Under)
// below the threshold are ADDITIONAL strength indicators — they never
// replace or weaken the mandatory rules.
//
// Ranked markets (lower qualifying percentages = stronger, deterministic
// tie-breaking) update live as tick analysis produces new data. Clicking a
// ranked market selects it for the user's own Over/Under contract
// operations via the lab's existing market-selection mechanism — the
// monitor NEVER executes, purchases or initiates trades, owns no money
// management and stays separate from the Trade Settings card.
// ═══════════════════════════════════════════════════════════════════════
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import classNames from 'classnames';
import Icon from '@/components/shared_ui/icon/icon';
import Text from '@/components/shared_ui/text';
import ToggleSwitch from '@/components/shared_ui/toggle-switch/toggle-switch';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    appendOverUnderDigit,
    AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS,
    AUTO_MARKET_MONITOR_SIDE_FILTER_OPTIONS,
    AutoMarketMonitorRow,
    AutoMarketMonitorSettings,
    createOverUnderDistributionFromCounts,
    describeAutoMarketMonitorSettings,
    evaluateAutoMarketMonitorMarket,
    getOverUnderMarketGroup,
    normalizeAutoMarketMonitorSideFilter,
    rankAutoMarketMonitorMarkets,
} from './auto-market-monitor-engine';
import {
    buildAutoMarketMonitorNotificationBatch,
    createMonitorDomPlayback,
    createMonitorNotificationSequencer,
    deriveAutoMarketMonitorEvents,
    filterAutoMarketMonitorEventsByCooldown,
    MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT,
    MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT,
    MONITOR_DISQUALIFIED_SOUND_DEFAULT,
    MONITOR_FOUND_SOUND_DEFAULT,
    MONITOR_SOUND_OPTIONS,
    monitorAnnouncementThresholdFor,
    normalizeMonitorAnnounceBuffer,
    normalizeMonitorSoundId,
    type TMonitorAnnounceStateMap,
    type TMonitorCooldownMap,
    type TMonitorDomPlayback,
    type TMonitorNotificationSequencer,
} from './auto-market-monitor-sounds';
import CollapsibleCard from './collapsible-card';
import { DropdownField, HintsBehindQuestion, NumberField, QuestionHint } from './form-fields';
import { readFreshMatchesLiveTick } from './matches-tool-engine';

// Monitoring cadence — the exact conventions of the lab's other scanners.
const SAMPLE_BATCH_CONCURRENCY = 4; // markets seeded per batch
const PUBLISH_THROTTLE_MS = 250; // ranked-list UI refresh cadence
const SUBSCRIBE_RETRY_MS = 60000; // ONLY failed subscriptions are retried — never a rescan cycle

// Same shape as the Over/Under scanner's per-market state (the lab's
// established monitoring state conventions).
type TMonitorMarketState = {
    symbol: string;
    displayName: string;
    digits: number[];
    counts: number[];
    decimalPlaces: number;
    revision: number;
    hasFreshLiveTick: boolean;
    lastTickEpoch: number | null;
    subscriptionId: string | null;
    subscribed: boolean;
    /** Epoch ms of the last subscription ATTEMPT (retry throttling for
     * failed subscriptions only — live subscriptions are never dropped). */
    lastAttemptAtEpochMs: number;
};

type TAutoMarketMonitorCardProps = {
    settings: AutoMarketMonitorSettings;
    onSettingsChange: (patch: Partial<AutoMarketMonitorSettings>) => void;
    /** The lab's discovered Over/Under-capable market list (digitMarkets —
     * the same source the tool's Market Categories UI groups). Grouped
     * here with the tool's own group mapping, all groups selected by
     * default. */
    markets: { symbol: string; display_name: string }[];
    /** The lab's shared analysis window ("Ticks to Analyse", default
     * 1,000). */
    tickCount: number;
    /** The lab's currently selected market (row highlight only). */
    selectedMarketSymbol: string;
    /** Existing market-selection mechanism — selects the market for the
     * user's own Over/Under contract operations. NEVER trades. */
    onSelectMarket: (symbol: string) => void;
    /** Automation extension (Over & Under Automation tool only): an
     * EXTERNAL ranking source. When provided, the card renders these
     * rows (the automation scanner's REAL eligibility — the derived
     * losing digits it actually trades on) instead of running its own
     * internal scan, with `statusText` as the live status line and
     * `emptyMessage` while no rows exist yet. All controls (category
     * filters, market toggles, notifications, sounds) keep driving the
     * caller's settings; the `enabled` toggle then governs only the
     * sound/voice alerts — the ranking itself is always live because
     * the automation scanner owns the subscriptions. */
    externalRanking?: {
        rows: AutoMarketMonitorRow[];
        statusText: string;
        emptyMessage: string;
    };
    /**
     * Scoped presentation mode (Signal Seeker only — correction spec §3).
     * 'monitor' (default, every other tool): the full monitoring UI.
     * 'category-selection': ONLY the four Market Category selectors with
     * their individual market circles — no rankings, monitoring toggle,
     * signal side, threshold or notifications are rendered, and the
     * internal scan/notification effects never run. Selection state,
     * callbacks and persistence behave EXACTLY as in monitor mode.
     */
    mode?: 'monitor' | 'category-selection';
    /** Optional card title override (Signal Seeker renders "Market Category"). */
    title?: string;
    /** Fold-state persistence key override. Default: the shared global
     * monitor key (unchanged behavior for every existing caller). Signal
     * Seeker passes a per-user key for per-account presentation isolation. */
    foldPersistenceKey?: string;
    /** Read-only legacy fold keys consulted before the default. */
    foldLegacyKeys?: string[];
};

export const AutoMarketMonitorCard = ({
    settings,
    onSettingsChange,
    markets,
    tickCount,
    selectedMarketSymbol,
    onSelectMarket,
    externalRanking,
    mode = 'monitor',
    title,
    foldPersistenceKey,
    foldLegacyKeys,
}: TAutoMarketMonitorCardProps) => {
    const isCategorySelection = mode === 'category-selection';
    const [helpOpen, setHelpOpen] = useState(false);
    const [internalRows, setInternalRows] = useState<AutoMarketMonitorRow[]>([]);
    const [statusText, setStatusText] = useState('OFF');
    // The ranked rows this render displays: the EXTERNAL automation
    // ranking when provided, otherwise the card's own internal scanner.
    const rows = externalRanking ? externalRanking.rows : internalRows;

    // Latest values for per-tick reads (threshold edits must not restart
    // the monitor — no resubscription, just an immediate re-rank).
    const settingsRef = useRef(settings);
    settingsRef.current = settings;
    const windowRef = useRef<number>(1000);
    windowRef.current = Math.max(1, Math.round(Number(tickCount) || 1000));
    const onSelectMarketRef = useRef(onSelectMarket);
    onSelectMarketRef.current = onSelectMarket;
    // Reassigned by the lifecycle effect; threshold edits trigger it
    // WITHOUT restarting the subscriptions.
    const recalculateRef = useRef<() => void>(() => {});

    // ── Market grouping (the lab's standard mapping, reused) ─────
    // The lab's digitMarkets list is the discovery source; active_symbols
    // supplies the metadata and getOverUnderMarketGroup — the exact group
    // mapping the tool's Market Categories UI renders — buckets every
    // market into the four Over/Under groups.
    const marketsByGroup = useMemo(() => {
        const activeSymbols = (api_base.active_symbols as Array<Record<string, unknown>> | undefined) || [];
        const grouped = Object.fromEntries(
            AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.map(option => [option.value, []])
        ) as Record<string, { symbol: string; display_name: string }[]>;
        markets.forEach(market => {
            const metadata = activeSymbols.find(symbol => symbol.symbol === market.symbol) || (market as Record<string, unknown>);
            const group = getOverUnderMarketGroup(metadata);
            if (grouped[group]) grouped[group].push(market);
        });
        Object.values(grouped).forEach(groupMarkets => {
            groupMarkets.sort((left, right) => left.display_name.localeCompare(right.display_name));
        });
        return grouped;
    }, [markets]);

    // Flatten the grouped markets once per change — the discovery source
    // IS the Over/Under market list (nothing invented).
    const discovered = useMemo(() => {
        const entries: { symbol: string; displayName: string; group: string }[] = [];
        AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.forEach(option => {
            (marketsByGroup[option.value] || []).forEach(market => {
                entries.push({ symbol: market.symbol, displayName: market.display_name, group: option.value });
            });
        });
        return entries;
    }, [marketsByGroup]);

    const marketsKey = useMemo(() => discovered.map(entry => entry.symbol).sort().join('|'), [discovered]);

    // Markets actually monitored: group enabled AND market not explicitly
    // disabled — both selection layers respected; default = all selected.
    const selectedSymbolsKey = useMemo(
        () =>
            discovered
                .filter(
                    entry =>
                        settings.marketGroups[entry.group] !== false &&
                        settings.markets[entry.symbol] !== false
                )
                .map(entry => entry.symbol)
                .sort()
                .join('|'),
        [discovered, settings.marketGroups, settings.markets]
    );
    const discoveredInfoRef = useRef(discovered);
    discoveredInfoRef.current = discovered;

    // ── Market monitor lifecycle ────────────────────────────────────────
    // The Over/Under scanner's exact subscription discipline: one shared
    // onMessage tick listener, per-market ticks_history seed + one live
    // `ticks` subscription, rolling digit window, batched seeding, 250 ms
    // throttled publish, forget-everything cleanup. No rescan cycles.
    // (SKIPPED entirely when an externalRanking is provided — the
    // automation scanner already owns the subscriptions; a duplicate
    // internal scan would double the stream load and could disagree with
    // the eligibility the automation actually trades on.)
    useEffect(() => {
        if (externalRanking || isCategorySelection) {
            setInternalRows([]);
            return;
        }
        const enabled = settingsRef.current.enabled;
        const requiredSampleSize = windowRef.current;
        if (!enabled || !selectedSymbolsKey) {
            setInternalRows([]);
            setStatusText(
                enabled
                    ? !marketsKey
                        ? 'Waiting for the Over/Under market list…'
                        : 'Select at least one market category or market.'
                    : 'OFF'
            );
            return;
        }

        let active = true;
        const states = new Map<string, TMonitorMarketState>();
        let publishTimer: ReturnType<typeof setTimeout> | null = null;
        let messageSubscription: { unsubscribe?: () => void } | null = null;
        const symbols = selectedSymbolsKey.split('|');

        const buildRow = (state: TMonitorMarketState): AutoMarketMonitorRow => {
            const snapshot = createOverUnderDistributionFromCounts(
                state.counts,
                state.digits.length,
                requiredSampleSize,
                state.revision,
                Date.now(),
                state.subscribed && state.hasFreshLiveTick
            );
            const info = discoveredInfoRef.current.find(entry => entry.symbol === state.symbol);
            return evaluateAutoMarketMonitorMarket(
                state.symbol,
                state.displayName,
                info?.group || '',
                snapshot,
                settingsRef.current.threshold,
                state.subscribed,
                settingsRef.current.sideFilter
            );
        };

        const publish = () => {
            if (!active || publishTimer) return;
            publishTimer = setTimeout(() => {
                publishTimer = null;
                if (!active) return;
                setInternalRows(rankAutoMarketMonitorMarkets(Array.from(states.values()).map(buildRow)));
            }, PUBLISH_THROTTLE_MS);
        };

        // Threshold edits re-rank the existing windows immediately — the
        // monitor is never restarted for a threshold change.
        recalculateRef.current = () => {
            if (!active) return;
            setInternalRows(rankAutoMarketMonitorMarkets(Array.from(states.values()).map(buildRow)));
        };

        const appendDigit = (state: TMonitorMarketState, digit: number) => {
            // The existing digit-distribution pipeline — the same rolling
            // window + counts bookkeeping every Over/Under scanner uses.
            appendOverUnderDigit(state.digits, state.counts, digit, requiredSampleSize);
            state.revision += 1;
            state.hasFreshLiveTick = true;
        };

        const subscribeMarket = async (symbol: string, displayName: string) => {
            if (!active || !api_base?.api) return;
            const existing = states.get(symbol);
            if (existing?.subscribed) return;
            const state: TMonitorMarketState =
                existing ??
                ({
                    symbol,
                    displayName,
                    digits: [],
                    counts: new Array(10).fill(0) as number[],
                    decimalPlaces: 2,
                    revision: 0,
                    hasFreshLiveTick: false,
                    lastTickEpoch: null,
                    subscriptionId: null,
                    subscribed: false,
                    lastAttemptAtEpochMs: 0,
                } as TMonitorMarketState);
            states.set(symbol, state);
            state.displayName = displayName;
            state.lastAttemptAtEpochMs = Date.now();

            try {
                // Step 1 — digit history seed (the Over/Under scanner's
                // exact request shape).
                const history: any = await api_base.api.send({
                    ticks_history: symbol,
                    end: 'latest',
                    style: 'ticks',
                    count: requiredSampleSize,
                    adjust_start_time: 1,
                });
                if (!active || history?.error) return;
                const rawPrecision =
                    history?.pip_size ??
                    history?.history?.pip_size ??
                    (api_base?.pip_sizes as Record<string, number>)?.[symbol];
                const parsedPrecision = Number(rawPrecision);
                if (!Number.isInteger(parsedPrecision) || parsedPrecision < 0) return;
                state.decimalPlaces = parsedPrecision;
                const prices: Array<number | string> = (history?.history?.prices || []).slice(-requiredSampleSize);
                const digits = prices
                    .map(quote => extractRowDigit(quote, state.decimalPlaces))
                    .filter((digit): digit is number => digit !== null);
                digits.forEach(digit => {
                    state.digits.push(digit);
                    state.counts[digit] += 1;
                });
                const times: number[] = (history?.history?.times || []).map((epoch: unknown) => Number(epoch));
                const latestEpoch = times[times.length - 1];
                state.lastTickEpoch = Number.isFinite(latestEpoch) ? latestEpoch : null;
                state.revision += 1;

                // Step 2 — live tick subscription on the shared WebSocket.
                const subscription: any = await api_base.api.send({ ticks: symbol, subscribe: 1 });
                const subscriptionId: string | null = subscription?.subscription?.id || null;
                if (!active || subscription?.error) {
                    if (subscriptionId) {
                        void Promise.resolve(api_base.api.send({ forget: subscriptionId })).catch(() => undefined);
                    }
                    return;
                }
                state.subscriptionId = subscriptionId;
                state.subscribed = true;

                const initialTick = readFreshMatchesLiveTick(state.symbol, state.lastTickEpoch, subscription);
                if (initialTick) {
                    if (initialTick.subscriptionId) state.subscriptionId = initialTick.subscriptionId;
                    const digit = extractRowDigit(initialTick.tick.quote!, state.decimalPlaces);
                    if (digit !== null) {
                        const epoch = Number(initialTick.tick.epoch);
                        if (Number.isFinite(epoch)) state.lastTickEpoch = epoch;
                        appendDigit(state, digit);
                    }
                }
                publish();
            } catch {
                // One unavailable market must never interrupt the other
                // monitor workers. Failed subscriptions are retried on the
                // slow cadence below — never a rescan cycle.
            }
        };

        const start = async () => {
            // ONE shared onMessage listener for every monitored market
            // (the Over/Under scanner's convention — fewer subscriptions,
            // no per-market listeners).
            messageSubscription =
                api_base.api.onMessage?.()?.subscribe(({ data }: { data: any }) => {
                    if (!active || data?.msg_type !== 'tick') return;
                    const symbol = data?.tick?.symbol || data?.echo_req?.ticks;
                    if (typeof symbol !== 'string') return;
                    const state = states.get(symbol);
                    if (!state || !state.subscribed) return;
                    const liveTick = readFreshMatchesLiveTick(state.symbol, state.lastTickEpoch, data);
                    if (!liveTick) return;
                    if (liveTick.subscriptionId) state.subscriptionId = liveTick.subscriptionId;
                    const digit = extractRowDigit(liveTick.tick.quote!, state.decimalPlaces);
                    if (digit === null) return;
                    const epoch = Number(liveTick.tick.epoch);
                    if (Number.isFinite(epoch)) state.lastTickEpoch = epoch;
                    appendDigit(state, digit);
                    // Publish on EVERY fresh tick (throttled) — rankings
                    // follow the live stream continuously.
                    publish();
                }) || null;

            for (let index = 0; index < symbols.length && active; index += SAMPLE_BATCH_CONCURRENCY) {
                const batch = symbols.slice(index, index + SAMPLE_BATCH_CONCURRENCY);
                await Promise.all(
                    batch.map(symbol => {
                        const info = discoveredInfoRef.current.find(entry => entry.symbol === symbol);
                        return subscribeMarket(symbol, info?.displayName || symbol);
                    })
                );
            }
            publish();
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

        void start();

        return () => {
            active = false;
            if (publishTimer) {
                clearTimeout(publishTimer);
                publishTimer = null;
            }
            clearInterval(retryInterval);
            messageSubscription?.unsubscribe?.();
            messageSubscription = null;
            recalculateRef.current = () => {};
            states.forEach(state => {
                if (state.subscriptionId && api_base?.api) {
                    try {
                        void Promise.resolve(api_base.api.send({ forget: state.subscriptionId })).catch(
                            () => undefined
                        );
                    } catch {
                        /* best effort */
                    }
                }
                state.subscriptionId = null;
                state.subscribed = false;
                state.digits.length = 0;
            });
            states.clear();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.enabled, selectedSymbolsKey, marketsKey, tickCount, isCategorySelection]);

    useEffect(() => {
        recalculateRef.current();
    }, [settings.threshold]);

    // Signal Side edits re-rank the existing windows immediately too —
    // like a threshold change, a side-filter change never restarts the
    // monitor or touches the subscriptions.
    useEffect(() => {
        recalculateRef.current();
    }, [settings.sideFilter]);

    // ── Notifications (sound + voice) ───────────────────────────────────
    // Every publish derives found / disqualified events from the ranked
    // rows (per signal side) against the monitor's announcement line —
    // found alerts wait for the market to sit the configured announcement
    // buffer inside the actual qualification boundary (default 0.1%,
    // editable in the Notifications section) and disqualification alerts
    // fire only for announced signals that truly leave it — damps
    // threshold flapping with a short per-signal cooldown and hands ONE
    // batch to the FIFO
    // sequencer — the site sounds chain first, the voice sentence
    // follows, batches queue and never overlap. The Advanced Candle
    // Master's voice alerts are the accuracy inspiration; the delivery
    // here adds the non-intrusive queueing.
    const prevAnnounceStateRef = useRef<TMonitorAnnounceStateMap>(new Map());
    const cooldownRef = useRef<TMonitorCooldownMap>(new Map());
    const sequencerRef = useRef<TMonitorNotificationSequencer | null>(null);
    const playbackRef = useRef<TMonitorDomPlayback | null>(null);
    // Latest notification settings for per-publish reads (toggling a
    // setting applies to the next publish without restarting anything).
    const notificationSettingsRef = useRef({
        soundAlerts: settings.soundAlerts,
        foundSound: settings.foundSound,
        disqualifiedSound: settings.disqualifiedSound,
        voiceFound: settings.voiceFound,
        voiceDisqualified: settings.voiceDisqualified,
    });
    notificationSettingsRef.current = {
        soundAlerts: settings.soundAlerts,
        foundSound: settings.foundSound,
        disqualifiedSound: settings.disqualifiedSound,
        voiceFound: settings.voiceFound,
        voiceDisqualified: settings.voiceDisqualified,
    };
    // The live announcement line for the current threshold + buffer —
    // the depth a market must reach inside the qualification boundary
    // before its found alert fires. Shown wherever the wait is described
    // (Notifications hint, buffer field hint, help panel).
    const announcementLinePercent = monitorAnnouncementThresholdFor(
        settings.threshold,
        normalizeMonitorAnnounceBuffer(settings.announceBuffer)
    ).toFixed(2);

    const stopMonitorNotifications = useCallback(() => {
        if (sequencerRef.current) {
            sequencerRef.current.stop();
            sequencerRef.current = null;
        }
        if (playbackRef.current) {
            playbackRef.current.stop();
            playbackRef.current = null;
        }
    }, []);

    useEffect(() => {
        // Category-selection mode never announces anything — it renders no
        // ranking rows and owns no subscriptions (Signal Seeker scoping).
        if (isCategorySelection) return;
        if (!settings.enabled) {
            // OFF — forget the observation baseline and silence everything.
            prevAnnounceStateRef.current = new Map();
            cooldownRef.current = new Map();
            stopMonitorNotifications();
            return;
        }
        const { events, next } = deriveAutoMarketMonitorEvents(
            prevAnnounceStateRef.current,
            rows,
            settingsRef.current.threshold,
            normalizeMonitorAnnounceBuffer(settingsRef.current.announceBuffer)
        );
        prevAnnounceStateRef.current = next;
        if (!events.length) return;
        const { allowed, updated } = filterAutoMarketMonitorEventsByCooldown(events, cooldownRef.current, Date.now());
        cooldownRef.current = updated;
        if (!allowed.length) return;
        const batch = buildAutoMarketMonitorNotificationBatch(allowed, notificationSettingsRef.current);
        if (!batch.sounds.length && !batch.voice) return;
        if (!playbackRef.current) playbackRef.current = createMonitorDomPlayback();
        if (!sequencerRef.current) {
            sequencerRef.current = createMonitorNotificationSequencer(playbackRef.current);
        }
        sequencerRef.current.enqueue(batch);
    }, [rows, settings.enabled, stopMonitorNotifications, isCategorySelection]);

    // A Signal Side change re-observes every market under the new scan
    // scope — a UI change, NOT a market disqualification, so the
    // observation baseline resets silently (cooldowns stay).
    useEffect(() => {
        prevAnnounceStateRef.current = new Map();
    }, [settings.sideFilter]);

    // Leaving the card must never leave speech or sounds behind.
    useEffect(() => () => stopMonitorNotifications(), [stopMonitorNotifications]);

    // Status line.
    useEffect(() => {
        // Category-selection mode shows no status line (Signal Seeker scoping).
        if (isCategorySelection) return;
        if (!settings.enabled) {
            setStatusText('OFF');
            return;
        }
        const qualifiedCount = rows.filter(row => row.qualifies).length;
        const liveCount = rows.filter(row => row.subscribed).length;
        const samplingCount = rows.filter(row => row.sampleSize < (windowRef.current ?? 0)).length;
        const sideLabel =
            settings.sideFilter === 'over'
                ? 'OVER SIDE'
                : settings.sideFilter === 'under'
                  ? 'UNDER SIDE'
                  : 'BOTH SIDES';
        setStatusText(
            `MONITORING · ${sideLabel} · ${liveCount} live · ${qualifiedCount} qualified` +
                (samplingCount > 0 ? ` · ${samplingCount} sampling` : '')
        );
    }, [rows, settings.enabled, settings.sideFilter, isCategorySelection]);

    // ── Selection helpers ───────────────────────────────────────────────
    const patchMarketGroup = (group: string, enabled: boolean) => {
        onSettingsChange({ marketGroups: { ...settings.marketGroups, [group]: enabled } });
    };
    const patchMarket = (symbol: string, monitored: boolean) => {
        onSettingsChange({ markets: { ...settings.markets, [symbol]: monitored } });
    };
    const selectAllMarkets = (monitored: boolean) => {
        const next: Record<string, boolean> = { ...settings.markets };
        discovered.forEach(entry => {
            next[entry.symbol] = monitored;
        });
        onSettingsChange({ markets: next });
    };

    const selectedCount = discovered.filter(
        entry => settings.marketGroups[entry.group] !== false && settings.markets[entry.symbol] !== false
    ).length;
    const topRow = rows.find(row => row.qualifies) ?? null;
    const subtitle = !settings.enabled
        ? 'OFF — enable to monitor Over/Under markets'
        : topRow
          ? `${statusText} · Top: ${topRow.displayName} (${topRow.side?.toUpperCase()})`
          : statusText;

    const handleRowClick = (row: AutoMarketMonitorRow) => {
        // Selection ONLY — the existing market-selection mechanism. This
        // card has no execution path of any kind.
        onSelectMarketRef.current(row.symbol);
    };

    const statusLabelFor = (row: AutoMarketMonitorRow): string => {
        if (row.qualifies) {
            if (row.side === 'both') return 'QUALIFIED · OVER + UNDER';
            return row.side === 'over' ? 'QUALIFIED · OVER' : 'QUALIFIED · UNDER';
        }
        if (row.sampleSize < (windowRef.current ?? 0)) return 'SAMPLING';
        return 'WATCHING';
    };

    const percentageChain = (percentages: number[], startDigit: number): string =>
        percentages.map((value, index) => `${startDigit + index} ${value.toFixed(2)}%`).join(' · ');

    return (
        <CollapsibleCard
            title={title ?? 'Auto Market Monitor'}
            subtitle={isCategorySelection ? undefined : subtitle}
            defaultOpen={false}
            persistenceKey={foldPersistenceKey ?? 'digit_trading_lab_auto_market_monitor_open'}
            legacyKeys={foldLegacyKeys}
        >
            <div className='dtl__mm-body'>
                <HintsBehindQuestion>
                    {!isCategorySelection && (
                    <>
                    {/* Master toggle — DISABLED by default; MONITOR-ONLY.
                        The toggle stands alone on its row; the Signal Side
                        dropdown lives in its own section below. */}
                    <div className='dtl__step-hedging-toolbar'>
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Enable Monitoring
                                    </Text>
                                    <QuestionHint
                                        label='Enable Monitoring'
                                        text='Monitor only — watches your selected Over/Under markets, qualifies them by digit distribution and ranks them live. This card never executes, purchases or initiates trades.'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-over-under-monitor-enabled'
                                name='Auto Market Monitor'
                                is_enabled={settings.enabled}
                                handleToggle={() => onSettingsChange({ enabled: !settings.enabled })}
                            />
                        </div>
                        <button
                            type='button'
                            className='dtl__step-hedging-help-toggle'
                            aria-label='How this monitor works'
                            aria-expanded={helpOpen}
                            onClick={() => setHelpOpen(open => !open)}
                        >
                            ?
                        </button>
                    </div>

                    {helpOpen && (
                        <div className='dtl__step-hedging-help'>
                            <Text size='xxs' color='general'>
                                <strong>How it works</strong> — every selected market is monitored live on the shared
                                connection with the same digit distribution the lab's scanners already use (your
                                Ticks to Analyse window). No rescan cycles, no duplicate subscriptions.
                            </Text>
                            <Text size='xxs' color='general'>
                                <strong>Signal Side</strong> — Both (the default) scans every selected market for Strong
                                Over AND Strong Under signals. Choose Over or Under to scan ONLY the chosen signal side:
                                its digits alone decide qualification, the other side is not evaluated, reported or
                                ranked, and switching back to Both restores the full two-sided scan instantly.
                            </Text>
                            <Text size='xxs' color='general'>
                                <strong>Qualification</strong> — Strong Over: digits 0, 1, 2 and 3 must EACH sit
                                strictly below the qualification threshold (default 9.9%). Strong Under: digits 6, 7,
                                8 and 9 must EACH sit strictly below it. A market meeting both qualifies for Both.
                                Digit 4 (Over) and digit 5 (Under) below the threshold are additional strength
                                indicators — they never replace or weaken the mandatory rules.
                            </Text>
                            <Text size='xxs' color='general'>
                                <strong>Ranking</strong> — qualified markets are ranked by strength: lower qualifying
                                percentages first (worst mandatory digit, then their average, then the additional
                                digit, then the market name). Rankings update live as tick analysis produces new data.
                            </Text>
                            <Text size='xxs' color='general'>
                                <strong>Selection, never execution</strong> — clicking a ranked market selects it for
                                your own Over/Under operations on the existing cards (trading, stake and money
                                management stay yours). The monitor cannot purchase anything and stays separate from
                                Trade Settings.
                            </Text>
                            <Text size='xxs' color='general'>
                                <strong>Notifications</strong> — alerts stay calm while the list stays live: the ranking
                                shows every market inside the actual qualification boundary immediately, but a found
                                alert waits until the market sits {settings.announceBuffer.toFixed(2)}% deeper (at or
                                below {announcementLinePercent}% with your {settings.threshold.toFixed(2)}% threshold)
                                so borderline candidates cannot chatter. An announced market is reported as
                                disqualified only when it truly leaves the boundary. The Announcement sound (default)
                                plus a spoken market name report found signals, the Severe error sound (default) plus
                                a spoken disqualification report lost ones. Sound and voice are switched
                                independently in the Notifications section, and every alert is queued so none of
                                them ever overlaps another.
                            </Text>
                        </div>
                    )}

                    {/* Signal Side — its own section (the Enable Monitoring
                        toggle stays alone on its row above). Both is the
                        default full two-sided scan; Over / Under scan ONLY
                        the chosen signal side. */}
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Signal Side
                                </Text>
                                <QuestionHint
                                    label='Signal Side'
                                    text='Both (the default) scans every market for Strong Over AND Strong Under signals. Choose Over or Under to scan ONLY that signal side — the other side is not evaluated, reported or ranked until you switch back to Both.'
                                />
                            </span>
                        </div>
                    </div>
                    <div className='dtl__mm-row'>
                        <DropdownField
                            noLabel
                            value={settings.sideFilter}
                            options={AUTO_MARKET_MONITOR_SIDE_FILTER_OPTIONS}
                            onChange={value =>
                                onSettingsChange({ sideFilter: normalizeAutoMarketMonitorSideFilter(value) })
                            }
                        />
                    </div>

                    {/* Qualification threshold — editable, default 9.9%. */}
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Qualification Threshold (%)
                                </Text>
                                <QuestionHint
                                    label='Qualification Threshold'
                                    text='A digit qualifies as low only when its percentage is STRICTLY below this value. Default 9.9%. Editing it re-ranks every market immediately without restarting the monitor.'
                                />
                            </span>
                        </div>
                    </div>
                    <div className='dtl__mm-row'>
                        <NumberField
                            label='Threshold'
                            hint='Digits must be strictly below this percentage. Editable 1–25, step 0.1, default 9.9.'
                            value={settings.threshold}
                            onChange={value =>
                                onSettingsChange({
                                    threshold:
                                        Math.round(
                                            Math.min(25, Math.max(1, Number.isFinite(value) ? value : 9.9)) * 100
                                        ) / 100,
                                })
                            }
                            min={1}
                            max={25}
                            step={0.1}
                        />
                    </div>

                    {/* Notifications — sound + voice alerts for
                        qualification changes. Sound alerts default ON with
                        the Announcement / Severe error assignment, voice
                        alerts default ON and name the market; every channel
                        is switchable right here and batches queue so alerts
                        never overlap. */}
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Notifications
                                </Text>
                                <QuestionHint
                                    label='Notifications'
                                    text='Alerts stay quiet until it matters: found alerts fire when a market sits the announcement buffer (default 0.1%, editable below) inside the qualification boundary — the ranking list itself still shows every market inside the actual boundary — and a disqualification alert fires only when an announced market truly leaves that boundary. Sound alerts play the site sounds with a per-event picker (Silent silences one event); voice alerts speak the market name with its signal side. Both channels are ON by default and alerts queue so they never talk over each other.'
                                />
                            </span>
                        </div>
                    </div>
                    {/* Announcement buffer — the editable wait behind every
                        found alert (default 0.1%): the depth a market must
                        reach inside the actual boundary before it announces.
                        Notifications only — the ranking list never waits
                        for it. */}
                    <div className='dtl__mm-row'>
                        <NumberField
                            label='Announcement buffer (%)'
                            hint={`Found alerts wait until a market sits this far inside the qualification boundary — the announcement line is ${announcementLinePercent}% with your ${settings.threshold.toFixed(
                                2
                            )}% threshold. Editable 0–2, step 0.05, default 0.1; 0 announces at the boundary itself. The ranking list ignores this buffer.`}
                            value={settings.announceBuffer}
                            onChange={value =>
                                onSettingsChange({ announceBuffer: normalizeMonitorAnnounceBuffer(value) })
                            }
                            min={MONITOR_ANNOUNCE_BUFFER_MIN_PERCENT}
                            max={MONITOR_ANNOUNCE_BUFFER_MAX_PERCENT}
                            step={0.05}
                        />
                    </div>
                    <div className='dtl__step-hedging-toolbar'>
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Sound alerts
                                    </Text>
                                    <QuestionHint
                                        label='Sound alerts'
                                        text='Play the site notification sounds: Announcement when a market qualifies, Severe error when it is disqualified — both by default. Pick a different sound per event below; Silent silences that event.'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-monitor-sound-alerts'
                                name='Sound alerts'
                                is_enabled={settings.soundAlerts}
                                handleToggle={() => onSettingsChange({ soundAlerts: !settings.soundAlerts })}
                            />
                        </div>
                    </div>
                    {settings.soundAlerts && (
                        <>
                            <div className='dtl__mm-row'>
                                <DropdownField
                                    label='Qualified market found'
                                    hint='The sound played when a market is announced — its percentages sit at least the announcement buffer (default 0.1%, editable above) inside the qualification boundary as Strong Over, Strong Under or Both. Default Announcement — Silent turns the sound for this event off.'
                                    value={settings.foundSound}
                                    options={MONITOR_SOUND_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            foundSound: normalizeMonitorSoundId(value, MONITOR_FOUND_SOUND_DEFAULT),
                                        })
                                    }
                                />
                            </div>
                            <div className='dtl__mm-row'>
                                <DropdownField
                                    label='Market disqualified'
                                    hint='The sound played when an announced market leaves the qualification boundary. Default Severe error — Silent turns the sound for this event off.'
                                    value={settings.disqualifiedSound}
                                    options={MONITOR_SOUND_OPTIONS}
                                    onChange={value =>
                                        onSettingsChange({
                                            disqualifiedSound: normalizeMonitorSoundId(
                                                value,
                                                MONITOR_DISQUALIFIED_SOUND_DEFAULT
                                            ),
                                        })
                                    }
                                />
                            </div>
                        </>
                    )}
                    <div className='dtl__step-hedging-toolbar'>
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Voice — market found
                                    </Text>
                                    <QuestionHint
                                        label='Voice — market found'
                                        text='Speaks which market was announced and for which signal — e.g. "Strong Over signal found on Volatility 100 Index". ON by default; several markets are grouped into one short sentence, strongest first.'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-monitor-voice-found'
                                name='Voice market found'
                                is_enabled={settings.voiceFound}
                                handleToggle={() => onSettingsChange({ voiceFound: !settings.voiceFound })}
                            />
                        </div>
                    </div>
                    <div className='dtl__step-hedging-toolbar'>
                        <div className='dtl__mm-reset-heading'>
                            <div>
                                <span className='dtl__mm-labelrow'>
                                    <Text size='xs' color='prominent'>
                                        Voice — disqualification
                                    </Text>
                                    <QuestionHint
                                        label='Voice — disqualification'
                                        text='Speaks when an announced market is disqualified — e.g. "Strong Over signal disqualified on Volatility 100 Index". ON by default; the sentence queues after any other alert so voices never overlap.'
                                    />
                                </span>
                            </div>
                            <ToggleSwitch
                                id='dtl-monitor-voice-disqualified'
                                name='Voice disqualification'
                                is_enabled={settings.voiceDisqualified}
                                handleToggle={() =>
                                    onSettingsChange({ voiceDisqualified: !settings.voiceDisqualified })
                                }
                            />
                        </div>
                    </div>

                    </>
                    )}

                    {/* Market categories — every group and market the
                        lab's scanners support, ALL selected by default. */}
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Market Categories
                                </Text>
                                <QuestionHint
                                    label='Market Categories'
                                    text={
                                        discovered.length
                                            ? `Every Over/Under market group and market, all selected by default (${selectedCount} of ${discovered.length} markets currently monitored). Toggle whole categories or individual markets.`
                                            : 'Discovering the Over/Under market groups…'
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
                    <div className='dtl__monitor-market-groups'>
                        {AUTO_MARKET_MONITOR_MARKET_GROUP_OPTIONS.map(option => {
                            const groupMarkets = marketsByGroup[option.value] || [];
                            return (
                                <MonitorMarketGroup
                                    key={option.value}
                                    label={option.label}
                                    enabled={settings.marketGroups[option.value] !== false}
                                    markets={groupMarkets}
                                    marketSelections={settings.markets}
                                    onEnabledChange={enabled => patchMarketGroup(option.value, enabled)}
                                    onMarketChange={patchMarket}
                                />
                            );
                        })}
                    </div>

                    {!isCategorySelection && (
                    <>
                    {/* Ranked market list — qualified first, lower qualifying
                        percentages = stronger. Click selects the market ONLY. */}
                    <div className='dtl__mm-reset-heading'>
                        <div>
                            <span className='dtl__mm-labelrow'>
                                <Text size='xs' color='prominent'>
                                    Live Ranking
                                </Text>
                                <QuestionHint
                                    label='Live Ranking'
                                    text={describeAutoMarketMonitorSettings(settings)}
                                />
                            </span>
                        </div>
                    </div>
                    <div className='dtl__step-hedging-rows'>
                        {rows.length === 0 ? (
                            <Text size='xxs' color='less-prominent'>
                                {settings.enabled ? 'Waiting for live data…' : 'Enable monitoring to begin.'}
                            </Text>
                        ) : (
                            rows.map(row => (
                                <button
                                    type='button'
                                    key={row.symbol}
                                    className={classNames('dtl__step-hedging-row', 'dtl__monitor-row', {
                                        'dtl__step-hedging-row--top': row.qualifies && row.rank === 1,
                                        'dtl__step-hedging-row--ready': row.qualifies,
                                        'dtl__monitor-row--selected': selectedMarketSymbol === row.symbol,
                                    })}
                                    aria-label={`Select ${row.displayName} for Over/Under operations`}
                                    onClick={() => handleRowClick(row)}
                                >
                                    <span className='dtl__step-hedging-row-rank'>#{row.rank}</span>
                                    <span className='dtl__monitor-row-market'>
                                        <span className='dtl__step-hedging-row-name'>{row.displayName}</span>
                                        <small className='dtl__monitor-row-group'>{row.groupName}</small>
                                    </span>
                                    {settings.sideFilter !== 'under' && row.side !== 'under' && (
                                        <span className='dtl__monitor-row-digits' title='Over digits 0–3 (%)'>
                                            <small>O</small>
                                            {percentageChain(row.overPercentages, 0)}
                                        </span>
                                    )}
                                    {settings.sideFilter !== 'over' && row.side !== 'over' && (
                                        <span className='dtl__monitor-row-digits' title='Under digits 6–9 (%)'>
                                            <small>U</small>
                                            {percentageChain(row.underPercentages, 6)}
                                        </span>
                                    )}
                                    {row.overAdditional && (
                                        <span
                                            className='dtl__monitor-row-extra'
                                            title='Additional strength: digit 4 below threshold'
                                        >
                                            +4 {row.over4Percentage.toFixed(2)}%
                                        </span>
                                    )}
                                    {row.underAdditional && (
                                        <span
                                            className='dtl__monitor-row-extra'
                                            title='Additional strength: digit 5 below threshold'
                                        >
                                            +5 {row.under5Percentage.toFixed(2)}%
                                        </span>
                                    )}
                                    <span
                                        className={classNames(
                                            'dtl__over-under-result-side',
                                            'dtl__monitor-row-side',
                                            row.side && `dtl__over-under-result-side--${row.side}`
                                        )}
                                    >
                                        {row.side ? row.side.toUpperCase() : '—'}
                                    </span>
                                    <span
                                        className={classNames('dtl__step-hedging-row-status', {
                                            'dtl__step-hedging-row-status--ready': row.qualifies,
                                        })}
                                    >
                                        {statusLabelFor(row)}
                                    </span>
                                    <span className='dtl__step-hedging-row-live'>
                                        {row.subscribed ? 'LIVE' : 'WAIT'}
                                    </span>
                                </button>
                            ))
                        )}
                    </div>
                    {settings.enabled && (
                        <Text size='xxs' color='less-prominent'>
                            Click a market to select it for your own Over/Under operations — the monitor never
                            executes, purchases or initiates trades.
                        </Text>
                    )}
                    </>
                    )}
                </HintsBehindQuestion>
            </div>
        </CollapsibleCard>
    );
};

// Extract last decimal digit from a raw price — identical logic to the
// lab's extractRawDigit / useDigitStream (kept local to avoid an import
// cycle with the lab module).
const extractRowDigit = (quote: number | string, dp: number): number | null => {
    const num = Number(quote);
    if (!Number.isFinite(num)) return null;
    const formatted = num.toFixed(Math.max(0, dp));
    for (let i = formatted.length - 1; i >= 0; i--) {
        const ch = formatted.charCodeAt(i);
        if (ch >= 48 && ch <= 57) return ch - 48; // '0'-'9'
    }
    return null;
};

// ─── Market category group (the four Over/Under categories) ─────────────
// Same disclosure structure and classes as the lab's existing market-group
// selector, scoped to this card's data.
const MonitorMarketGroup = ({
    label,
    enabled,
    markets,
    marketSelections,
    onEnabledChange,
    onMarketChange,
}: {
    label: string;
    enabled: boolean;
    markets: { symbol: string; display_name: string }[];
    marketSelections: Record<string, boolean>;
    onEnabledChange: (enabled: boolean) => void;
    onMarketChange: (symbol: string, enabled: boolean) => void;
}) => {
    const [open, setOpen] = useState(false);
    const selectedCount = markets.filter(market => marketSelections[market.symbol] !== false).length;
    const disclosureId = `auto-monitor-markets-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

    return (
        <section
            className={classNames('dtl__matches-market-group', {
                'dtl__matches-market-group--checked': enabled,
            })}
        >
            <div className='dtl__matches-market-group-header'>
                <label className='dtl__matches-category'>
                    <input
                        type='checkbox'
                        checked={enabled}
                        onChange={event => onEnabledChange(event.target.checked)}
                    />
                    <span>
                        <span className='dtl__matches-market-group-label'>{label}</span>
                        <span className='dtl__matches-market-group-count'>
                            {markets.length
                                ? `${selectedCount} of ${markets.length} markets selected`
                                : 'No supported markets available'}
                        </span>
                    </span>
                </label>
                <button
                    type='button'
                    className='dtl__matches-market-group-toggle'
                    aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
                    aria-expanded={open}
                    aria-controls={disclosureId}
                    onClick={() => setOpen(value => !value)}
                >
                    <Icon icon='IcChevronDown' className={classNames('dtl__matches-fold-chevron', {
                        'dtl__matches-fold-chevron--open': open,
                    })} />
                </button>
            </div>
            {open && (
                <div
                    id={disclosureId}
                    className='dtl__matches-market-list'
                    role='group'
                    aria-label={`${label} markets`}
                >
                    {markets.map(market => {
                        const selected = marketSelections[market.symbol] !== false;
                        return (
                            <label key={market.symbol} className='dtl__matches-market-option'>
                                <input
                                    type='checkbox'
                                    checked={selected}
                                    disabled={!enabled}
                                    onChange={event => onMarketChange(market.symbol, event.target.checked)}
                                />
                                <span>{market.display_name}</span>
                            </label>
                        );
                    })}
                </div>
            )}
        </section>
    );
};

export default AutoMarketMonitorCard;

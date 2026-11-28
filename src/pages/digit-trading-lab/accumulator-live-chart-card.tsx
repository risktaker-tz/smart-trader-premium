// ═══════════════════════════════════════════════════════════════════
// Accumulators Chart card — byte-for-byte the standalone app's chart
// ═══════════════════════════════════════════════════════════════════
// The Accumulators card's dedicated live chart is THE standalone
// Accumulators app's chart (github.com/risktaker-tz/Accumulators),
// rebuilt with the lab's own ids, connection and feed:
//
//   • THE APP'S OWN CHART COMPONENT — the same official SmartCharts
//     build the app renders (@deriv-com/smartcharts-champion, the
//     Flutter-powered SmartCharts v2), composed exactly like the app's
//     SmartChartWrapper: tick chart ("line", granularity 0) by
//     default, the same ToolbarWidget (ChartMode, StudyLegend, Views,
//     DrawTools, Share — the desktop-only parts gated exactly like the
//     app does), the same ChartTitle market browser on top, the same
//     settings, the same mobile max-tick rule, the same deferred-mount
//     guard (plus the app's own Flutter service-worker cleanup that
//     rules out the blank-canvas race), the same floating draw-tools
//     positions and the same hidden chart footer.
//   • THE CORRECT ACCUMULATORS CHART API — the feed is the official
//     Deriv API from developers.deriv.com (llms.txt): public market
//     data over wss://api.derivws.com/trading/v1/options/ws/public
//     (no OTP, no auth), the market addressed as `underlying_symbol`,
//     via ./accumulator-chart-feed.ts. The chart's quotes surface
//     (getQuotes / subscribeQuotes / unsubscribeQuotes) and the
//     chartData payload (active_symbols + trading_times) the
//     champion chart requires at mount come from that one connection,
//     mirroring the standalone app's use-smartcharts-api and
//     use-smartchart-chart-data hooks shape for shape.
//   • VIVID GROWING BARRIERS PER THE SELECTED GROWTH RATE — the card
//     subscribes to the real ACCU proposal stream on the same
//     connection (underlying_symbol, basis:'stake', growth_rate, the
//     optional limit_order.take_profit) and renders the upper/lower
//     barrier pair with the app's exact barrier configuration
//     (BETWEEN shade, non-draggable, offscreen indicators hidden,
//     price label shown). The barriers grow by the selected growth
//     rate after every tick exactly as the API computes them — 3%
//     (0.03) by default, always changeable in Accumulator Settings —
//     so the two lines visibly fan out as the growth compounds. Like
//     the app, the displayed pair is the PREVIOUS tick's (the current
//     spot is judged against it) and turns red the moment the spot
//     touches or crosses either line: green #008832 inside, red
//     #cc2e3d crossed.
//   • THE APP'S MARKET BROWSER — picking a market from the chart's
//     ChartTitle goes through the lab's shared symbol store, so the
//     lab's own Market Selection, tick streams and engines all follow
//     the same switch (nothing can drift out of sync).
//   • SHARED TRADING VIEW ESCAPE — the header carries the same
//     "Open Trading View" action as every other Live Chart card: the
//     lab's one shared full-view Trading View (the app's own
//     charts.deriv.com embed) opens over the lab, and the escape route
//     ("Back to Trading Lab") lives in the app header while it is open.
//
// The card owns nothing else — no market read-out, no tick counter
// strip: the standalone app's chart area is exactly the chart. The
// subscriptions live while the card is unfolded and are fully
// released on collapse/unmount — no stream of any kind outlives the
// card. A closed or accumulator-less market simply shows the chart
// without barrier lines; purchases are guarded separately by the
// family availability check, never by this preview.
// ═══════════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    ChartMode,
    ChartTitle,
    DrawTools,
    setSmartChartsPublicPath,
    Share,
    SmartChart,
    StudyLegend,
    ToolbarWidget,
    Views,
} from '@deriv-com/smartcharts-champion';
import { useDevice } from '@deriv-com/ui';
import { useStore } from '@/hooks/useStore';
import CollapsibleCard from './collapsible-card';
import OpenTradingViewAction from './open-trading-view-action';
import UnderDevelopmentBadge from './under-development-badge';
import {
    getAccumulatorChartFeed,
    type AccumulatorChartData,
    type AccumulatorProposalInfo,
} from './accumulator-chart-feed';
import '@deriv-com/smartcharts-champion/dist/smartcharts.css';

// Champion lazy-loads its language chunks, fonts and the Flutter chart
// engine from the app's public path. The build copies the package's
// whole dist to /smartcharts-champion/ (rsbuild output.copy), so the
// chart resolves its assets from there exactly like the standalone app
// resolves its own from its public root.
setSmartChartsPublicPath(`${process.env.PREMIUM_BASE_PATH || '/premium'}/smartcharts-champion/`);

/** Configuration for a single barrier rendered on the chart — the
 * standalone app's ChartBarrier interface, field for field. */
interface ChartBarrier {
    /** Shade type: 'ABOVE', 'BELOW', 'BETWEEN', 'OUTSIDE', 'NONE_SINGLE', 'NONE_DOUBLE'. */
    shade?: string;
    /** Barrier line color. */
    color?: string;
    /** Shade fill color (CSS variable on the shade div). */
    shadeColor?: string;
    /** Text color on the price label. */
    foregroundColor?: string;
    /** High barrier price value (absolute). */
    high?: number | string;
    /** Low barrier price value (absolute). */
    low?: number | string;
    /** Whether barriers are relative to the current spot price. */
    relative?: boolean;
    /** Whether the barrier can be dragged by the user. */
    draggable?: boolean;
    /** Hide the horizontal barrier line. */
    hideBarrierLine?: boolean;
    /** Hide the offscreen barrier indicator arrow. */
    hideOffscreenBarrier?: boolean;
    /** Hide the offscreen barrier line. */
    hideOffscreenLine?: boolean;
    /** Hide the price label on the barrier. */
    hidePriceLabel?: boolean;
}

/** Positions for SmartCharts floating drawing-tools menu — the
 * standalone app's SMART_CHART_DRAWING_TOOL_POSITION. */
const SMART_CHART_DRAWING_TOOL_POSITION = {
    mobile: { x: 100, y: 100 },
    desktop: { x: 200, y: 200 },
} as const;

// The standalone app's own accumulator barrier colours — green while
// the spot is inside the growing pair, red the moment it touches or
// crosses either line.
const BARRIER_COLOR_SAFE = '#008832';
const BARRIER_COLOR_CROSSED = '#cc2e3d';

interface AccumulatorLiveChartCardProps {
    /** The lab's selected market symbol. */
    symbol: string;
    symbolDisplayName: string;
    /** The lab's current base stake — drives the live proposal preview. */
    stake: number;
    /** The configured per-tick growth fraction (e.g. 0.03 = 3%). */
    growthRate: number;
    /** Automatic take-profit amount; null/0 when disabled. */
    takeProfit: number | null;
    currency: string;
    contractLabel?: string;
    showDevBadge?: boolean;
}

// The lab's own chart instance id — a constant, so the chart switches
// markets through its `symbol` prop exactly like the standalone app's
// chart and the app's own chart page (no remount on market change).
const CHART_ID = 'dtl-accumulator-chart';

const AccumulatorLiveChartCard: React.FC<AccumulatorLiveChartCardProps> = ({
    symbol,
    stake,
    growthRate,
    takeProfit,
    currency,
    contractLabel = 'Accumulators',
    showDevBadge = true,
}) => {
    const store = useStore();
    const isDarkMode = Boolean(store?.ui?.is_dark_mode_on);
    const { isMobile } = useDevice();
    const [chartType, setChartType] = useState<string | undefined>('line');
    // Accumulators are tick contracts — the tick chart is the default view.
    const [granularity, setGranularity] = useState(0);
    const [chartData, setChartData] = useState<AccumulatorChartData | undefined>(undefined);
    const [proposal, setProposal] = useState<AccumulatorProposalInfo | null>(null);

    // ── chartData — the payload the champion chart requires at mount ──
    // active_symbols + trading_times from the feed's own connection,
    // mapped exactly like the standalone app's use-smartchart-chart-data.
    useEffect(() => {
        let cancelled = false;
        getAccumulatorChartFeed()
            .loadChartData()
            .then(data => {
                if (!cancelled) setChartData(data);
            })
            .catch(() => {
                // A failed metadata load leaves the skeleton up; the next
                // mount (or a re-unfold of the card) retries.
            });
        return () => {
            cancelled = true;
        };
    }, []);

    // ── ACCU proposal preview stream — the growing barriers ──
    // Rebuilt on every relevant parameter change; fully released on
    // cleanup. Barriers follow the standalone app's verified
    // delayed-display rule (implemented in the feed, exactly like the
    // app's use-accumulator-proposal): the pair shown on the chart is
    // the PREVIOUS tick's pair, because the current spot is judged
    // against those barriers — and it turns red the moment the spot
    // touches or crosses either of them.
    useEffect(() => {
        if (!symbol || !Number.isFinite(stake) || stake <= 0
            || !Number.isFinite(growthRate) || growthRate <= 0) {
            setProposal(null);
            return undefined;
        }
        const feed = getAccumulatorChartFeed();
        setProposal(null);
        return feed.subscribeAccumulatorProposal(
            { symbol, amount: stake, growthRate, currency, takeProfit },
            nextProposal => setProposal(nextProposal),
        );
    }, [symbol, stake, growthRate, takeProfit, currency]);

    // The growing barrier pair — the standalone app's exact barrier
    // configuration, only rendered while the proposal stream reports
    // live barriers for the current parameters. Green while the spot is
    // inside, red the moment it touches or crosses either line.
    const barrierColor = proposal?.hasCrossedBarrier ? BARRIER_COLOR_CROSSED : BARRIER_COLOR_SAFE;
    const chartBarriers = useMemo<ChartBarrier[]>(
        () =>
            proposal?.highBarrier && proposal?.lowBarrier
                ? [
                    {
                        shade: 'BETWEEN',
                        high: proposal.highBarrier,
                        low: proposal.lowBarrier,
                        relative: false,
                        draggable: false,
                        hideBarrierLine: false,
                        hideOffscreenBarrier: true,
                        hideOffscreenLine: true,
                        hidePriceLabel: false,
                        color: barrierColor,
                        shadeColor: barrierColor,
                    },
                ]
                : [],
        [proposal, barrierColor],
    );

    // The feed's SmartCharts quote surface — stable identities so the
    // chart's internal subscription bookkeeping never churns.
    const getQuotes = useCallback(
        (params: { symbol: string; granularity?: number; count?: number; start?: number; end?: number }) =>
            getAccumulatorChartFeed().getQuotes(params),
        [],
    );
    const subscribeQuotes = useCallback(
        (params: { symbol: string; granularity?: number; style?: string }, callback: (quote: Record<string, unknown>) => void) =>
            getAccumulatorChartFeed().subscribeQuotes(params, callback),
        [],
    );
    const unsubscribeQuotes = useCallback(
        (request?: { symbol?: string; granularity?: number }, callback?: (quote: Record<string, unknown>) => void) => {
            getAccumulatorChartFeed().unsubscribeQuotes(request, callback);
        },
        [],
    );

    // The app's built-in market browser: picking a symbol goes through
    // the lab's shared symbol store — the same switch the app performs
    // — so the lab's Market Selection, tick streams and engines all
    // follow it and nothing can drift out of sync.
    const handleChartSymbolChange = useCallback(
        (nextSymbol: string) => {
            const chartStore = store?.chart_store;
            if (!chartStore || !nextSymbol || nextSymbol === chartStore.symbol) return;
            chartStore.onSymbolChange(nextSymbol);
        },
        [store],
    );

    const chartSettings = useMemo(
        () => ({
            language: 'en' as const,
            isHighestLowestMarkerEnabled: false,
            theme: isDarkMode ? 'dark' : 'light',
        }),
        [isDarkMode],
    );

    const toolbarWidget = useCallback(
        () => (
            <ToolbarWidget>
                <ChartMode onChartType={setChartType} onGranularity={setGranularity} />
                {!isMobile && <StudyLegend />}
                {!isMobile && <Views onChartType={setChartType} onGranularity={setGranularity} />}
                <DrawTools />
                {!isMobile && <Share />}
            </ToolbarWidget>
        ),
        [isMobile],
    );

    const topWidgets = useCallback(
        () => <ChartTitle onChange={handleChartSymbolChange} />,
        [handleChartSymbolChange],
    );

    // Deferred SmartCharts mounting — the standalone app's mount guard:
    // SmartChart is committed one render after the wrapper so the
    // Flutter engine's constructor never races a detached DOM node
    // (React can yield between the component constructor — which kicks
    // off the engine's async initializeEngine — and the DOM commit,
    // producing a blank canvas). The guard also unregisters any Flutter
    // standalone-app service worker an earlier deployment may have left
    // behind — it caches chart assets and serves stale engine code,
    // the other trigger for a blank canvas.
    const [isReadyToMount, setIsReadyToMount] = useState(false);
    useEffect(() => {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.getRegistrations().then(registrations => {
                registrations
                    .filter(registration => registration.active?.scriptURL.includes('flutter_service_worker'))
                    .forEach(registration => registration.unregister());
            }).catch(() => { /* the guard is best-effort */ });
        }
        setIsReadyToMount(true);
    }, []);

    return (
        <CollapsibleCard
            title='Accumulators Chart'
            headerActions={<OpenTradingViewAction />}
            subtitle={
                <>
                    <span>{contractLabel}</span>{' '}
                    {showDevBadge && <UnderDevelopmentBadge />} — live ticks with the growing barrier pair
                </>
            }
            defaultOpen={false}
            persistenceKey='digit_trading_lab_live_chart_open.accumulators'
            className='dtl__section--live-chart'
        >
            <div className='dtl__live-chart'>
                <div className='dtl__live-chart-frame' dir='ltr'>
                    {isReadyToMount && chartData ? (
                        <SmartChart
                            id={CHART_ID}
                            key={CHART_ID}
                            chartData={chartData}
                            getQuotes={getQuotes}
                            subscribeQuotes={subscribeQuotes}
                            unsubscribeQuotes={unsubscribeQuotes}
                            isConnectionOpened
                            isLive
                            isMobile={isMobile}
                            symbol={symbol}
                            chartType={chartType}
                            granularity={granularity}
                            barriers={chartBarriers}
                            contracts_array={[]}
                            chartControlsWidgets={null}
                            chartStatusListener={() => { /* the chart's own status is informational only */ }}
                            stateChangeListener={() => { /* the chart's own lifecycle is informational only */ }}
                            onSettingsChange={() => { /* settings live in the card's environment */ }}
                            clearChart={false}
                            enabledChartFooter={false}
                            enabledNavigationWidget={!isMobile}
                            isVerticalScrollEnabled={false}
                            drawingToolFloatingMenuPosition={
                                isMobile
                                    ? SMART_CHART_DRAWING_TOOL_POSITION.mobile
                                    : SMART_CHART_DRAWING_TOOL_POSITION.desktop
                            }
                            maxTick={isMobile ? (granularity === 0 ? 8 : 24) : undefined}
                            settings={chartSettings}
                            toolbarWidget={toolbarWidget}
                            topWidgets={topWidgets}
                        />
                    ) : (
                        <div className='dtl__live-chart-loading'>
                            {isReadyToMount
                                ? 'Loading the Accumulators chart…'
                                : 'Connecting to the official Deriv chart…'}
                        </div>
                    )}
                </div>
            </div>
        </CollapsibleCard>
    );
};

export default AccumulatorLiveChartCard;

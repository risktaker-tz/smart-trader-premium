// ═══════════════════════════════════════════════════════════════════
// Contract Family Live Chart card — official Deriv SmartCharts
// ═══════════════════════════════════════════════════════════════════
// A dedicated, COLLAPSED-BY-DEFAULT card that embeds the OFFICIAL Deriv
// chart library (@deriv-com/derivatives-charts — the same SmartCharts the
// app's chart page uses; NOT TradingView).
//
//   • The chart is bound to the lab's selected market — it follows the
//     MarketSelector above the card and remounts whenever the market
//     changes, so a chart can never show another market's data. The
//     chart's built-in Markets button (ChartTitle / symbol selector) is
//     disabled via topWidgets — the market can only be changed from the
//     lab's own Market Selection above, which keeps the card stable and
//     prevents the chart from drifting to a symbol the lab doesn't know.
//   • The header also carries an "Open Trading View" action: the app's OWN
//     Trading View (the same charts.deriv.com embed the app's Trading View
//     tab uses) in a full-view layer below the app header, whose escape
//     route ("Back to Trading Lab", right after the live tick price) lives
//     in the app header while the view is open. The hosted chart loads and
//     remembers its own state and its built-in symbol search can load any
//     market — the SmartCharts embedding itself is untouched.
//   • It mounts ONLY when the user unfolds the card (collapsed by
//     default, remembered per family) and is fully interactive:
//     chart type, granularity, studies, views, draw tools, zoom/pan.
//   • showLastDigitStats is hard-disabled — no digit logic of any kind.
//   • Used by the eight NEW contract families (whose subtitles carry the
//     Under Development badge) AND — via the optional props — by the
//     pre-existing Rise/Fall, Only Ups/Downs and High/Low Tick families,
//     which render the same card without the badge and without a side
//     label. The pre-existing families' own analysis/trading cards are
//     untouched.
//   • Tick subscriptions are cleaned up on collapse/unmount; a market
//     that is closed resolves to an empty chart instead of an error.
// ═══════════════════════════════════════════════════════════════════

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Text from '@/components/shared_ui/text';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { useStore } from '@/hooks/useStore';
import ToolbarWidgets from '@/pages/chart/toolbar-widgets';
import { SmartChart } from '@deriv-com/derivatives-charts';
import { useDevice } from '@deriv-com/ui';
import CollapsibleCard from './collapsible-card';
import { NewContractFamily } from './deriv-contract-catalog';
import OpenTradingViewAction from './open-trading-view-action';
import UnderDevelopmentBadge from './under-development-badge';
import '@deriv-com/derivatives-charts/dist/smartcharts.css';

interface NewContractLiveChartCardProps {
    /** The contract family — used for the persistence key + chart id. */
    family: LiveChartFamily;
    /** User-facing family name (e.g. "Multipliers"). */
    contractLabel: string;
    /** User-facing selected side (e.g. "Multiplier Up"); omit for the
     * pre-existing families, which have no fixed side selection. */
    sideLabel?: string;
    /** The lab's selected market symbol. */
    symbol: string;
    symbolDisplayName: string;
    /** Whether the "Under Development" badge shows in the subtitle — only
     * the NEW contract families are under development; the pre-existing
     * families pass false and keep their names badge-free. */
    showDevBadge?: boolean;
}

/** The eight new contract families plus the three pre-existing families
 * that reuse this Trend/Chart card. */
export type LiveChartFamily = NewContractFamily | 'rise_fall' | 'only_ups_downs' | 'high_low_tick';

type TApiError = {
    error?: {
        code?: string;
        message?: string;
    };
};

const NewContractLiveChartCard: React.FC<NewContractLiveChartCardProps> = ({
    family,
    contractLabel,
    sideLabel,
    symbol,
    symbolDisplayName,
    showDevBadge = true,
}) => {
    const store = useStore();
    const isDarkMode = Boolean(store?.ui?.is_dark_mode_on);
    const { isDesktop, isMobile } = useDevice();
    const [chartType, setChartType] = useState('line');
    const [granularity, setGranularity] = useState(60);
    // chart_api.api is created asynchronously during app bootstrap —
    // poll briefly so an early expand never renders a dead chart.
    const [apiReady, setApiReady] = useState(() => Boolean(chart_api?.api));
    const subscriptionIdRef = useRef<string | null>(null);
    const messageSubscriptionRef = useRef<{ unsubscribe?: () => void } | null>(null);

    useEffect(() => {
        if (apiReady) return undefined;
        const timer = setInterval(() => {
            if (chart_api?.api) setApiReady(true);
        }, 300);
        return () => clearInterval(timer);
    }, [apiReady]);

    /** Drop the current tick subscription (listener + server forget). */
    const releaseSubscription = useCallback(() => {
        messageSubscriptionRef.current?.unsubscribe?.();
        messageSubscriptionRef.current = null;
        const subscription_id = subscriptionIdRef.current;
        subscriptionIdRef.current = null;
        if (subscription_id && chart_api?.api) {
            try {
                chart_api.api.send({ forget: subscription_id });
            } catch {
                // Best-effort cleanup — the connection may already be gone.
            }
        }
    }, []);

    // Collapse/unmount fully releases the card's chart subscriptions.
    useEffect(() => () => releaseSubscription(), [releaseSubscription]);

    const requestAPI = useCallback((req: unknown) => {
        if (!chart_api?.api) return Promise.resolve(null);
        return chart_api.api.send(req as Record<string, unknown>);
    }, []);

    const requestSubscribe = useCallback(
        async (req: { subscribe?: number }, callback: (data: unknown) => void) => {
            const api = chart_api?.api;
            if (!api) return;
            releaseSubscription();
            try {
                const history = await api.send(req as Record<string, unknown>);
                subscriptionIdRef.current =
                    (history as { subscription?: { id?: string } })?.subscription?.id ?? null;
                if (history) callback(history);
                if (req?.subscribe === 1) {
                    messageSubscriptionRef.current =
                        api
                            .onMessage()
                            ?.subscribe(({ data }: { data: unknown }) => callback(data)) ?? null;
                }
            } catch (error) {
                // A closed market resolves to an empty chart, never an error state.
                if ((error as TApiError)?.error?.code === 'MarketIsClosed') callback([]);
            }
        },
        [releaseSubscription],
    );

    return (
        <>
            <CollapsibleCard
                title='Live Chart'
                headerActions={<OpenTradingViewAction />}
                subtitle={
                    <>
                        <span>{contractLabel}</span>{' '}
                        {showDevBadge && <UnderDevelopmentBadge />} — official Deriv chart for the selected market
                    </>
                }
                defaultOpen={false}
                persistenceKey={`digit_trading_lab_live_chart_open.${family}`}
                className='dtl__section--live-chart'
            >
                <div className='dtl__live-chart'>
                    <div className='dtl__live-chart-head'>
                        <div className='dtl__barrier-meta-row'>
                            <Text size='xxs' color='less-prominent'>Selected Market</Text>
                            <Text size='xxs' weight='bold'>
                                {symbol ? `${symbolDisplayName || symbol} (${symbol})` : '—'}
                            </Text>
                        </div>
                        <div className='dtl__barrier-meta-row'>
                            <Text size='xxs' color='less-prominent'>Selected Contract</Text>
                            <Text size='xxs' weight='bold'>
                                {sideLabel ? `${contractLabel} · ${sideLabel}` : contractLabel}
                            </Text>
                        </div>
                    </div>
                    <div className='dtl__live-chart-frame' dir='ltr'>
                        {apiReady && symbol ? (
                            <SmartChart
                                id={`dtl-live-chart-${family}`}
                                key={`dtl-live-chart-${family}-${symbol}`}
                                barriers={[]}
                                chartType={chartType}
                                granularity={granularity}
                                symbol={symbol}
                                isMobile={isMobile}
                                isLive
                                showLastDigitStats={false}
                                chartControlsWidgets={null}
                                enabledChartFooter={false}
                                enabledNavigationWidget={!isMobile}
                                // No in-chart market button — the market is
                                // selected from the lab's Market Selection above.
                                topWidgets={() => null}
                                leftMargin={80}
                                settings={{
                                    assetInformation: false,
                                    countdown: true,
                                    isHighestLowestMarkerEnabled: false,
                                    language: 'en',
                                    position: 'bottom',
                                    theme: isDarkMode ? 'dark' : 'light',
                                }}
                                requestAPI={requestAPI}
                                requestForget={() => undefined}
                                requestForgetStream={() => undefined}
                                requestSubscribe={requestSubscribe}
                                toolbarWidget={() => (
                                    <ToolbarWidgets
                                        updateChartType={setChartType}
                                        updateGranularity={setGranularity}
                                        position='top'
                                        isDesktop={isDesktop}
                                    />
                                )}
                            />
                        ) : (
                            <div className='dtl__live-chart-loading'>
                                {!symbol ? 'Select a market to load the live chart…' : 'Connecting to the official Deriv chart…'}
                            </div>
                        )}
                    </div>
                </div>
            </CollapsibleCard>
        </>
    );
};

export default NewContractLiveChartCard;

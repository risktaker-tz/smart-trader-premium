import React, { lazy, Suspense, useEffect, useState } from 'react';
import classNames from 'classnames';
import { CreditCard, FlaskConical, Radar, Trophy } from 'lucide-react';
import { observer } from 'mobx-react-lite';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import ChunkLoader from '@/components/loader/chunk-loader';
import DesktopWrapper from '@/components/shared_ui/desktop-wrapper';
import Dialog from '@/components/shared_ui/dialog';
import MobileWrapper from '@/components/shared_ui/mobile-wrapper';
import Tabs from '@/components/shared_ui/tabs/tabs';
import TradeTypeConfirmationModal from '@/components/trade-type-confirmation-modal';
import TradingViewModal from '@/components/trading-view-chart/trading-view-modal';
import { DBOT_TABS, TAB_IDS } from '@/constants/bot-contents';
import { api_base, updateWorkspaceName } from '@/external/bot-skeleton';
import { CONNECTION_STATUS } from '@/external/bot-skeleton/services/api/observables/connection-status-stream';
import { isDbotRTL } from '@/external/bot-skeleton/utils/workspace';
import { useApiBase } from '@/hooks/useApiBase';
import usePublicFeatureFlags from '@/hooks/usePublicFeatureFlags';
import { useStore } from '@/hooks/useStore';
import {
    disableUrlParameterApplication,
    enableUrlParameterApplication,
    setupTradeTypeChangeListener,
} from '@/utils/blockly-url-param-handler';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { applyScopedThemePreset } from '@/utils/theme-presets';
import {
    checkAndShowTradeTypeModal,
    getModalState,
    handleTradeTypeCancel,
    handleTradeTypeConfirm,
    resetUrlParamProcessing,
    setModalStateChangeCallback,
} from '@/utils/trade-type-modal-handler';
import {
    LabelPairedChartLineCaptionRegularIcon,
    LabelPairedChartMixedCaptionRegularIcon,
    LabelPairedChartTradingviewMdRegularIcon,
    LabelPairedCircleStarCaptionRegularIcon,
    LabelPairedCopySmRegularIcon,
    LabelPairedObjectsColumnCaptionRegularIcon,
    LabelPairedPuzzlePieceTwoCaptionBoldIcon,
} from '@deriv/quill-icons/LabelPaired';
import { LegacyHomeNewIcon } from '@deriv/quill-icons/Legacy';
import { Localize, localize } from '@deriv-com/translations';
import { useDevice } from '@deriv-com/ui';
import RunPanel from '../../components/run-panel';
import ChartModal from '../chart/chart-modal';
import Dashboard from '../dashboard';
import RunStrategy from '../dashboard/run-strategy';
import Home from '../home';
import { RENDERED_TAB_ORDER } from './navigation-tabs';
import './main.scss';

const Analysis = lazy(() => import('../analysis'));
const AnalysisTool = lazy(() => import('../analysis-tool'));
const TradingView = lazy(() => import('../trading-view'));
const ChartWrapper = lazy(() => import('../chart/chart-wrapper'));
const SmartTraderPro = lazy(() => import('../smart-trader-pro'));
const FreeBots = lazy(() => import('../free-bots'));
const CopyTrading = lazy(() => import('../copy-trading'));
const Competition = lazy(() => import('../competition'));
const Payments = lazy(() => import('../payments/payments'));
const DigitTradingLab = lazy(() => import('../digit-trading-lab'));
const AutoPatternDetector = lazy(() => import('../auto-pattern-detector'));

const AppWrapper = observer(() => {
    const { connectionStatus } = useApiBase();
    const { dashboard, load_modal, run_panel, quick_strategy, summary_card, blockly_store } = useStore();
    const { is_loading } = blockly_store;
    const {
        active_tab,
        active_tour,
        is_chart_modal_visible,
        is_trading_view_modal_visible,
        setActiveTab,
        setWebSocketState,
        setActiveTour,
        setTourDialogVisibility,
    } = dashboard;
    const { dashboard_strategies, resetBotBuilderStrategy } = load_modal;
    const {
        is_dialog_open,
        is_drawer_open,
        dialog_options,
        onCancelButtonClick,
        onCloseDialog,
        onOkButtonClick,
        stopBot,
    } = run_panel;
    const { is_open } = quick_strategy;
    const { cancel_button_text, ok_button_text, title, message, dismissable, is_closed_on_cancel } = dialog_options as {
        [key: string]: string;
    };
    const { clear } = summary_card;
    const { HOME, DASHBOARD, BOT_BUILDER, SMART_TRADER_PRO } = DBOT_TABS;
    const init_render = React.useRef(true);
    const hash = [
        'home',
        'dashboard',
        'bot_builder',
        'smart_trader_pro',
        'chart',
        'analysis_tool',
        'more',
        'trading_view',
        'analysis',
        'free_bots',
        'copy_trading',
        'competitions',
        'payments',
        'digit_trading_lab',
        'auto_pattern_detector',
    ];
    const { isDesktop } = useDevice();
    const { flags, isLoaded: areFeatureFlagsLoaded } = usePublicFeatureFlags();
    const location = useLocation();
    const navigate = useNavigate();
    const [left_tab_shadow, setLeftTabShadow] = useState<boolean>(false);
    const is_smart_trader_focused = active_tab === SMART_TRADER_PRO;
    const is_home_focused = active_tab === HOME;
    const is_dashboard_focused = active_tab === DASHBOARD;
    const is_payments_focused = active_tab === DBOT_TABS.PAYMENTS;

    // ── Trading Lab keep-alive mount (MASTER INTEGRATION §6.6 — global
    // session ownership) ──
    // The shared Tabs host UNMOUNTS the inactive tab's content
    // (shared_ui/tabs renders only the active child). For the Trading Lab
    // that unmount previously stopped every Bubble Lab-origin session, tore
    // down the bubble-lab bridge, its tick stream and its scanner effects —
    // exactly the "trading stops because a route changed" behavior §6.6
    // forbids.
    //
    // Once the lab tab is activated for the first time, the lab is mounted
    // PERSISTENTLY through a portal whose target follows the tab pane:
    //
    //   • lab tab active   → target is the anchor div INSIDE the tab pane
    //     (the lab occupies exactly the pane it always did);
    //   • any other tab    → target is a hidden host (display:none) — the
    //     component tree stays MOUNTED, so its execution sessions, scanner
    //     subscriptions, settlement tracking, tick stream and Bubble Lab's
    //     bridge keep running across navigation (§6.4), and returning to
    //     the tab neither duplicates nor restarts anything.
    //
    // React 18 portals RE-PARENT the existing DOM on a container change —
    // the component instance and all its state survive. This is a mount
    // LIFETIME change only: the lab's own semantics (start/stop, layout,
    // execution) are untouched.
    const [labKeepAliveAnchor, setLabKeepAliveAnchor] = useState<HTMLElement | null>(null);
    const [isLabKeepAliveMounted, setIsLabKeepAliveMounted] = useState(false);
    const [labKeepAliveHost, setLabKeepAliveHost] = useState<HTMLDivElement | null>(null);
    const isLabTabActive = active_tab === DBOT_TABS.DIGIT_TRADING_LAB;
    useEffect(() => {
        if (isLabTabActive) setIsLabKeepAliveMounted(true);
    }, [isLabTabActive]);
    const labKeepAliveTarget = isLabTabActive ? labKeepAliveAnchor : labKeepAliveHost;

    const getSafeHomeSearch = () => {
        const params = new URLSearchParams(window.location.search);
        const authKeys = new Set([
            'code',
            'state',
            'error',
            'error_description',
            'token',
            'cur',
            'acct',
        ]);

        Array.from(params.keys()).forEach(key => {
            if (authKeys.has(key) || /^(acct|token|cur)\d+$/.test(key)) {
                params.delete(key);
            }
        });

        const nextSearch = params.toString();
        return nextSearch ? `?${nextSearch}` : '';
    };

    React.useEffect(() => {
        if (areFeatureFlagsLoaded && !flags.payment_agents_enabled && active_tab === DBOT_TABS.PAYMENTS) {
            setActiveTab(HOME);
        }
    }, [active_tab, areFeatureFlagsLoaded, flags.payment_agents_enabled, HOME, setActiveTab]);

    // Dedicated navigation-bar / Home-tab themes persist under their own
    // storage keys; re-apply them to the live elements on every mount so a
    // page reload or navigation restores the saved scoped looks. Without a
    // stored scoped preset both surfaces keep inheriting the app theme.
    React.useEffect(() => {
        applyScopedThemePreset('navbar');
        applyScopedThemePreset('home');
    }, []);

    // Trade type modal state
    const [tradeTypeModalState, setTradeTypeModalState] = useState(getModalState());

    /**
     * Helper function to get modal props with enhanced type safety and clear documentation
     *
     * Props serve distinct purposes:
     * - current_trade_type: Technical identifier for API/internal use (format: "category/type")
     * - current_trade_type_display_name: Human-readable name for UI display
     *
     * This separation ensures proper data flow between technical systems and user interface
     */
    const getTradeTypeModalProps = () => {
        const { tradeTypeData } = tradeTypeModalState;

        return {
            is_visible: tradeTypeModalState.isVisible,
            trade_type_display_name: tradeTypeData?.displayName || '',

            // Technical identifier for internal/API use (e.g., "callput/callput")
            // Used by backend systems and technical integrations
            current_trade_type: tradeTypeData?.currentTradeType
                ? `${tradeTypeData.currentTradeType.tradeTypeCategory}/${tradeTypeData.currentTradeType.tradeType}`
                : 'N/A',

            // Human-readable display name for UI (e.g., "Rise/Fall")
            // Used for user-facing text and modal content
            current_trade_type_display_name: tradeTypeData?.currentTradeTypeDisplayName || 'N/A',

            onConfirm: handleTradeTypeConfirm,
            onCancel: handleTradeTypeCancel,
        };
    };

    let tab_value: number | string = active_tab;
    const GetHashedValue = (tab: number) => {
        tab_value = location.hash?.split('#')[1];
        if (!tab_value) return tab;
        const hash_index = hash.indexOf(String(tab_value));
        return hash_index >= 0 ? hash_index : tab;
    };
    const active_hash_tab = GetHashedValue(active_tab);

    // Set up modal state change listener
    React.useEffect(() => {
        setModalStateChangeCallback(new_state => {
            setTradeTypeModalState(new_state);
        });
    }, [is_loading]);

    // Reset URL parameter processing when location changes
    React.useEffect(() => {
        resetUrlParamProcessing();
    }, [location.search]);

    React.useEffect(() => {
        const el_dashboard = document.getElementById('id-dbot-dashboard');
        if (!el_dashboard) return undefined;

        const observer_dashboard = new window.IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setLeftTabShadow(false);
                    return;
                }
                setLeftTabShadow(true);
            },
            {
                root: null,
                threshold: 0.5, // set offset 0.1 means trigger if atleast 10% of element in viewport
            }
        );
        observer_dashboard.observe(el_dashboard);
        // A missing dependency array here previously created a new observer on every
        // render without ever disconnecting the previous one (audit PERF-001).
        return () => observer_dashboard.disconnect();
    }, []);

    // Connection status effect: ported from protrades (official source)
    // Scope guard: this stop-on-disconnect belongs to the BOT BUILDER engine
    // only. `api_base.is_running` is set true exclusively by the bot-builder
    // trade engine's own lifecycle (scratch/dbot.js) — the Digit Trading Lab
    // never touches it. The previous DOM-marker check (`db-animation__stop-button`)
    // also matched Trading-Lab sessions on non-desktop devices (the lab opens
    // the run-panel drawer on Start, which mounts that button), so any routine
    // connection blip killed the lab's session mid-hedge, swept its pending
    // hedge-settlement subscriptions and showed the "bot has stopped" dialog.
    // A transient disconnect must never stop a lab session: lab legs settle
    // through the lab's own self-healing settlement transport.
    React.useEffect(() => {
        if (connectionStatus !== CONNECTION_STATUS.OPENED) {
            if (api_base.is_running) {
                clear();
                stopBot();
                api_base.setIsRunning(false);
                setWebSocketState(false);
            }
        }
    }, [clear, connectionStatus, setWebSocketState, stopBot]);

    // Update tab shadows height to match bot builder height
    const updateTabShadowsHeight = () => {
        const botBuilderEl = document.getElementById('id-bot-builder');
        const leftShadow = document.querySelector('.tabs-shadow--left') as HTMLElement;
        const rightShadow = document.querySelector('.tabs-shadow--right') as HTMLElement;

        if (botBuilderEl && leftShadow && rightShadow) {
            const height = botBuilderEl.offsetHeight;
            leftShadow.style.height = `${height}px`;
            rightShadow.style.height = `${height}px`;
        }
    };

    React.useEffect(() => {
        let pollTimeoutId: ReturnType<typeof setTimeout> | null = null;

        // Handle URL trade type parameters when switching to Bot Builder tab
        if (active_tab === BOT_BUILDER) {
            // Use requestAnimationFrame to ensure Blockly workspace is fully initialized
            requestAnimationFrame(() => {
                // Disable automatic URL parameter application to prevent changes before modal
                disableUrlParameterApplication();

                // Set up listener for manual trade type changes (only once)
                setupTradeTypeChangeListener();

                // Create unified handler for both immediate and delayed execution
                const handleTradeTypeModal = () => {
                    checkAndShowTradeTypeModal(
                        // onConfirm: Changes are now handled by the modal component
                        () => {
                            // Re-enable URL parameter application for future parameters
                            enableUrlParameterApplication();
                        },
                        // onCancel: URL parameter removal is now handled by the modal component
                        () => { }
                    );
                };

                // Wait for Blockly to finish loading before checking for URL parameters
                if (!blockly_store.is_loading) {
                    // Blockly is loaded, but add longer delay to ensure workspace is fully initialized
                    // and trade type fields are populated
                    setTimeout(() => {
                        handleTradeTypeModal();
                    }, 500);
                } else {
                    // Blockly is still loading, wait for it to finish with optimized polling
                    let pollAttempts = 0;
                    const maxPollAttempts = 10; // Maximum 5 seconds (10 * 500ms) - optimized performance

                    const checkBlocklyLoaded = () => {
                        if (!blockly_store.is_loading) {
                            handleTradeTypeModal();
                            return; // Exit polling once loaded
                        }

                        if (pollAttempts < maxPollAttempts) {
                            pollAttempts++;
                            // Use 500ms intervals for better performance (5x improvement from 100ms)
                            pollTimeoutId = setTimeout(checkBlocklyLoaded, 500);
                        } else {
                            console.warn(
                                'Blockly loading timeout after 5 seconds - proceeding without URL parameter check'
                            );
                        }
                    };

                    checkBlocklyLoaded();
                }
            });
        }

        // Cleanup function to prevent memory leaks
        return () => {
            if (pollTimeoutId) {
                clearTimeout(pollTimeoutId);
                pollTimeoutId = null;
            }
        };
    }, [active_tab, is_loading]);

    React.useEffect(() => {
        // Run on mount and when active tab changes
        updateTabShadowsHeight();

        if (is_open) {
            setTourDialogVisibility(false);
        }
        if (init_render.current) {
            const requested_tab = Number(active_hash_tab);
            const guarded_tab =
                requested_tab === DBOT_TABS.MORE ||
                (requested_tab === DBOT_TABS.FREE_BOTS && !flags.free_bots_enabled) ||
                (requested_tab === DBOT_TABS.PAYMENTS && !flags.payment_agents_enabled)
                    ? HOME
                    : requested_tab;
            setActiveTab(guarded_tab);
            if (!isDesktop) handleTabChange(guarded_tab);
            init_render.current = false;
        } else {
            // Preserve URL parameters when navigating and use /home as base path
            const currentSearch = getSafeHomeSearch();
            navigate(`/home${currentSearch}#${hash[active_tab] || hash[0]}`);
        }
        if (active_tour !== '') {
            setActiveTour('');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab]);

    React.useEffect(() => {
        const trashcan_init_id = setTimeout(() => {
            if (active_tab === BOT_BUILDER && (window as any).Blockly?.derivWorkspace?.trashcan) {
                const trashcanY = window.innerHeight - 250;
                let trashcanX;
                if (is_drawer_open) {
                    trashcanX = isDbotRTL() ? 380 : window.innerWidth - 460;
                } else {
                    trashcanX = isDbotRTL() ? 20 : window.innerWidth - 100;
                }
                (window as any).Blockly?.derivWorkspace?.trashcan?.setTrashcanPosition(trashcanX, trashcanY);
            }
        }, 100);

        return () => {
            clearTimeout(trashcan_init_id); // Clear the timeout on unmount
        };
        //eslint-disable-next-line react-hooks/exhaustive-deps
    }, [active_tab, is_drawer_open]);

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>;
        if (dashboard_strategies.length > 0) {
            // Needed to pass this to the Callback Queue as on tab changes
            // document title getting override by 'Bot | Deriv' only
            timer = setTimeout(() => {
                updateWorkspaceName();
            });
        }
        return () => {
            if (timer) clearTimeout(timer);
        };
    }, [dashboard_strategies, active_tab]);

    React.useEffect(() => {
        const handleGoHome = () => {
            setActiveTab(DBOT_TABS.HOME);
        };

        window.addEventListener('smart-traders:go-home', handleGoHome);
        return () => window.removeEventListener('smart-traders:go-home', handleGoHome);
    }, [setActiveTab]);

    const handleTabChange = React.useCallback(
        (tab_index: number) => {
            if (tab_index === DBOT_TABS.FREE_BOTS && !flags.free_bots_enabled) return;
            if (tab_index === DBOT_TABS.PAYMENTS && !flags.payment_agents_enabled) return;
            if (tab_index === BOT_BUILDER && active_tab !== BOT_BUILDER) {
                resetBotBuilderStrategy();
            }
            setActiveTab(tab_index);
            const el_id = TAB_IDS[tab_index];
            if (el_id) {
                const el_tab = document.getElementById(el_id);
                setTimeout(() => {
                    el_tab?.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
                }, 10);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [active_tab, flags.free_bots_enabled, flags.payment_agents_enabled]
    );

    const handleNavigationTabChange = React.useCallback(
        (rendered_tab_index: number) => {
            const tab_index = RENDERED_TAB_ORDER[rendered_tab_index];
            if (tab_index !== undefined) handleTabChange(tab_index);
        },
        [handleTabChange]
    );

    const handleLoginGeneration = async () => {
        const oauthUrl = await generateDerivOAuthUrl();
        window.location.replace(oauthUrl);
    };
    return (
        <React.Fragment>
            <div className='main'>
                <div
                    className={classNames('main__container', {
                        'main__container--active': active_tour && active_tab === DASHBOARD && !isDesktop,
                        'main__container--smart-trader-focused': is_smart_trader_focused,
                    })}
                >
                    <div className='main__container__tabs-wrapper'>
                        {!isDesktop && left_tab_shadow && <span className='tabs-shadow tabs-shadow--left' />}{' '}
                        <Tabs
                            active_index={RENDERED_TAB_ORDER.indexOf(active_tab)}
                            className='main__tabs'
                            is_scrollable
                            onTabItemClick={handleNavigationTabChange}
                            top
                            history={
                                {
                                    replace: (path: string) => navigate(path, { replace: true }),
                                    location: { pathname: location.pathname },
                                } as any
                            }
                        >
                            <div
                                label={
                                    <>
                                        <LegacyHomeNewIcon height='24px' width='24px' fill='var(--text-general)' />
                                        <Localize i18n_default_text='Home' />
                                    </>
                                }
                                id='id-smart-home'
                            >
                                <Home handleTabChange={handleTabChange} handleMoreTabClick={handleTabChange} />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedObjectsColumnCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Dashboard' />
                                    </>
                                }
                                id='id-dbot-dashboard'
                            >
                                <Dashboard handleTabChange={handleTabChange} />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedPuzzlePieceTwoCaptionBoldIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Bot Builder' />
                                    </>
                                }
                                id='id-bot-builder'
                            />
                            <div
                                label={
                                    <>
                                        <LabelPairedCircleStarCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Smart Trader Pro' />
                                    </>
                                }
                                id='id-smart-trader-pro'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading Smart Trader Pro...')} />
                                    }
                                >
                                    <SmartTraderPro onNavigate={handleTabChange} />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartLineCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Charts' />
                                    </>
                                }
                                id={
                                    is_chart_modal_visible || is_trading_view_modal_visible
                                        ? 'id-charts--disabled'
                                        : 'id-charts'
                                }
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading chart...')} />}
                                >
                                    <ChartWrapper show_digits_stats={false} />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartMixedCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Analysis Tool' />
                                    </>
                                }
                                id='id-analysis-tool'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading analysis tool...')} />
                                    }
                                >
                                    <AnalysisTool />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <FlaskConical size={24} color='var(--text-general)' />
                                        <Localize i18n_default_text='Trading Lab' />
                                    </>
                                }
                                id='id-digit-trading-lab'
                            >
                                {/* Keep-alive anchor (MASTER INTEGRATION §6.6): the
                                    lab renders INTO this pane through the persistent
                                    portal below. This div carries no lab state —
                                    switching tabs merely moves the existing DOM back
                                    into the hidden host; the session never stops. */}
                                <div
                                    ref={setLabKeepAliveAnchor}
                                    className='main__lab-keepalive-anchor'
                                    aria-hidden={!isLabTabActive || undefined}
                                />
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartTradingviewMdRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Trading View' />
                                    </>
                                }
                                id='id-trading-view'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading trading view...')} />
                                    }
                                >
                                    <TradingView />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedCopySmRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Copy Trading' />
                                    </>
                                }
                                id='id-copy-trading'
                            >
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading copy trading...')} />
                                    }
                                >
                                    <CopyTrading />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedCircleStarCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Free Bots' />
                                    </>
                                }
                                id={flags.free_bots_enabled ? 'id-free-bots' : 'id-free-bots--disabled'}
                            >
                                {flags.free_bots_enabled ? (
                                    <div className='free-bots-wrapper'>
                                        <Suspense
                                            fallback={
                                                <ChunkLoader message={localize('Please wait, loading free bots...')} />
                                            }
                                        >
                                            <FreeBots handleTabChange={handleTabChange} />
                                        </Suspense>
                                    </div>
                                ) : null}
                            </div>
                            <div
                                label={
                                    <>
                                        <Radar size={24} color='var(--text-general)' />
                                        <Localize i18n_default_text='Auto Pattern Detector' />
                                    </>
                                }
                                id='id-auto-pattern-detector'
                            >
                                <Suspense fallback={<ChunkLoader message={localize('Please wait, loading APD...')} />}>
                                    <AutoPatternDetector />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <LabelPairedChartMixedCaptionRegularIcon
                                            height='24px'
                                            width='24px'
                                            fill='var(--text-general)'
                                        />
                                        <Localize i18n_default_text='Analysis' />
                                    </>
                                }
                                id='id-analysis'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading analysis...')} />}
                                >
                                    <Analysis />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <Trophy size={24} color='var(--text-general)' />
                                        <Localize i18n_default_text='Competition' />
                                    </>
                                }
                                id='id-competitions'
                            >
                                <Suspense
                                    fallback={<ChunkLoader message={localize('Please wait, loading competition...')} />}
                                >
                                    <Competition />
                                </Suspense>
                            </div>
                            <div
                                label={
                                    <>
                                        <CreditCard size={24} color='var(--text-general)' />
                                        <Localize i18n_default_text='Payments' />
                                    </>
                                }
                                id='id-payments'
                            >
                                {flags.payment_agents_enabled ? (
                                    <Suspense
                                        fallback={
                                            <ChunkLoader message={localize('Please wait, loading payments...')} />
                                        }
                                    >
                                        <Payments />
                                    </Suspense>
                                ) : null}
                            </div>
                        </Tabs>
                        {/* Trading Lab keep-alive portal — rendered once the lab tab
                            has been activated; lives in the tab pane while that tab
                            is active and in the hidden host otherwise (state and DOM
                            preserved across the move — MASTER INTEGRATION §6.6). */}
                        {isLabKeepAliveMounted &&
                            labKeepAliveTarget &&
                            createPortal(
                                <Suspense
                                    fallback={
                                        <ChunkLoader message={localize('Please wait, loading trading lab...')} />
                                    }
                                >
                                    <DigitTradingLab />
                                </Suspense>,
                                labKeepAliveTarget
                            )}
                    </div>
                    {/* Persistent hidden host for the keep-alive portal — keeps the
                        Trading Lab fully mounted (sessions, scanners, Bubble Lab
                        bridge, live statistics) while any OTHER tab is displayed. */}
                    <div
                        ref={setLabKeepAliveHost}
                        className='main__lab-keepalive-host'
                        aria-hidden='true'
                    />
                </div>
            </div>
            <DesktopWrapper>
                {!is_smart_trader_focused && !is_home_focused && !is_dashboard_focused && !is_payments_focused && (
                    <div className='main__run-strategy-wrapper'>
                        {is_drawer_open && <RunStrategy />}
                        <RunPanel />
                    </div>
                )}
                <ChartModal />
                <TradingViewModal />
            </DesktopWrapper>
            <MobileWrapper>
                {!is_open &&
                    !is_smart_trader_focused &&
                    !is_home_focused &&
                    !is_dashboard_focused &&
                    !is_payments_focused && <RunPanel />}
            </MobileWrapper>
            <Dialog
                cancel_button_text={cancel_button_text || localize('Cancel')}
                className={classNames('dc-dialog__wrapper--fixed', {
                    'login-dialog': title === localize('You are not logged in'),
                })}
                confirm_button_text={ok_button_text || localize('Ok')}
                has_close_icon
                is_mobile_full_width={false}
                is_visible={is_dialog_open}
                onCancel={onCancelButtonClick || undefined}
                onClose={onCloseDialog}
                onConfirm={onOkButtonClick || onCloseDialog || undefined}
                portal_element_id='modal_root'
                title={title}
                login={handleLoginGeneration}
                dismissable={dismissable === 'true'} // Prevents closing on outside clicks
                is_closed_on_cancel={is_closed_on_cancel === 'true'}
            >
                {message}
            </Dialog>

            {/* Trade Type Confirmation Modal */}
            {(() => {
                const modalProps = getTradeTypeModalProps();
                return (
                    <TradeTypeConfirmationModal
                        is_visible={modalProps.is_visible}
                        trade_type_display_name={modalProps.trade_type_display_name}
                        current_trade_type={modalProps.current_trade_type}
                        current_trade_type_display_name={modalProps.current_trade_type_display_name}
                        onConfirm={modalProps.onConfirm}
                        onCancel={modalProps.onCancel}
                    />
                );
            })()}
        </React.Fragment>
    );
});

export default AppWrapper;

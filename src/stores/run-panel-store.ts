import { action, computed, makeObservable, observable, reaction, runInAction } from 'mobx';
import { botNotification } from '@/components/bot-notification/bot-notification';
import { notification_message } from '@/components/bot-notification/bot-notification-utils';
import { isSafari, mobileOSDetect, standalone_routes } from '@/components/shared';
import { contract_stages, TContractStage } from '@/constants/contract-stage';
import { run_panel } from '@/constants/run-panel';
import { ErrorTypes, MessageTypes, observer, unrecoverable_errors } from '@/external/bot-skeleton';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { getSelectedTradeType } from '@/external/bot-skeleton/scratch/utils';
// import { journalError, switch_account_notification } from '@/utils/bot-notifications';
import { helpers } from '@/utils/store-helpers';
import { generateUrlWithRedirect } from '@/utils/url-redirect-utils';
import { getAffiliateLinkFromDatabase } from '@/utils/supabase/appSettings';
import { Buy, ProposalOpenContract } from '@deriv/api-types';
import { TStores } from '@deriv/stores/types';
import { localize } from '@deriv-com/translations';
import { TDbot } from 'Types';
import RootStore from './root-store';

// Default fallback affiliate link
const DEFAULT_AFFILIATE_LINK = 'https://track.deriv.com/_lrL8kwhR7KH1hit6RV3zsGNd7ZgqdRLk/1/';

export type TContractState = {
    buy?: Buy;
    contract?: ProposalOpenContract;
    data: number;
    id: string;
};

export type TExternalMMMode = 'default' | 'martingale' | 'add_stake' | 'percentage';

const MM_MODE_CYCLE: TExternalMMMode[] = ['default', 'martingale', 'add_stake', 'percentage'];

const MM_MODE_DEFAULTS: Record<string, number> = {
    martingale: 2,
    add_stake: 1,
    percentage: 10,
};

export default class RunPanelStore {
    root_store: RootStore;
    dbot: TDbot;
    core: TStores;
    disposeReactionsFn: () => void;
    timer: NodeJS.Timeout | null;
    saved_workspace_run_id = '';

    constructor(root_store: RootStore, core: TStores) {
        makeObservable(this, {
            active_index: observable,
            contract_stage: observable,
            dialog_options: observable,
            has_open_contract: observable,
            is_running: observable,
            is_statistics_info_modal_open: observable,
            is_drawer_open: observable,
            is_dialog_open: observable,
            is_sell_requested: observable,
            run_id: observable,
            error_type: observable,
            show_bot_stop_message: observable,
            is_stop_button_visible: computed,
            is_stop_button_disabled: computed,
            is_clear_stat_disabled: computed,
            toggleDrawer: action,
            onBotSellEvent: action,
            setContractStage: action,
            setHasOpenContract: action,
            setIsRunning: action,
            onRunButtonClick: action,
            is_contracy_buying_in_progress: observable,
            OpenPositionLimitExceededEvent: action,
            onStopButtonClick: action,
            onClearStatClick: action,
            clearStat: action,
            toggleStatisticsInfoModal: action,
            setActiveTabIndex: action,
            onCloseDialog: action,
            stopMyBot: action,
            closeMultiplierContract: action,
            showStopMultiplierContractDialog: action,
            showLoginDialog: action,
            showRealAccountDialog: action,
            showClearStatDialog: action,
            showIncompatibleStrategyDialog: action,
            showContractUpdateErrorDialog: action,
            registerBotListeners: action,
            registerReactions: action,
            onBotRunningEvent: action,
            onBotStopEvent: action,
            onBotReadyEvent: action,
            onBotTradeAgain: action,
            onContractStatusEvent: action,
            onClickSell: action,
            sellContractById: action,
            clear: action,
            onBotContractEvent: action,
            onError: action,
            showErrorMessage: action,
            switchToJournal: action,
            unregisterBotListeners: action,
            handleInvalidToken: action,
            preloadAudio: action,
            onMount: action,
            onUnmount: action,
            // External MM
            external_mm_mode: observable,
            external_mm_value: observable,
            external_mm_active: observable,
            cycleExternalMM: action,
            setExternalMMValue: action,
            activateExternalMM: action,
            deactivateExternalMM: action,
            resetExternalMM: action,
        });

        this.root_store = root_store;
        this.dbot = this.root_store.dbot as TDbot;
        this.core = core;
        this.disposeReactionsFn = this.registerReactions();
        this.timer = null;
    }

    active_index = 0;
    contract_stage: TContractStage = contract_stages.NOT_RUNNING;
    dialog_options = {};
    has_open_contract = false;
    is_running = false;
    is_statistics_info_modal_open = false;
    is_drawer_open = true;
    is_dialog_open = false;
    is_sell_requested = false;
    show_bot_stop_message = false;
    is_contracy_buying_in_progress = false;

    // External Money Management
    external_mm_mode: TExternalMMMode = 'default';
    external_mm_value: number = 2;
    external_mm_active: boolean = false;

    run_id = '';
    onOkButtonClick: (() => void) | null = null;
    onCancelButtonClick: (() => void) | null = null;

    // when error happens, if it is unrecoverable_errors we reset run-panel
    // we activate run-button and clear trade info and set the ContractStage to NOT_RUNNING
    // otherwise we keep opening new contracts and set the ContractStage to PURCHASE_SENT
    error_type: ErrorTypes | undefined = undefined;

    get is_stop_button_visible() {
        return this.is_running || this.has_open_contract;
    }

    get is_stop_button_disabled() {
        // Only disable during IS_STOPPING to prevent double-click
        // PURCHASE_SENT is intentionally removed — user must always be able to stop instantly
        return this.contract_stage === (contract_stages.IS_STOPPING as number);
    }

    get is_clear_stat_disabled() {
        const { journal, transactions } = this.root_store;

        return (
            this.is_running ||
            this.has_open_contract ||
            (journal.unfiltered_messages.length === 0 && transactions?.transactions?.length === 0)
        );
    }

    setShowBotStopMessage = (show_bot_stop_message: boolean) => {
        this.show_bot_stop_message = show_bot_stop_message;
        if (!show_bot_stop_message) return;
        const handleNotificationClick = () => {
            const contract_type = getSelectedTradeType();
            const baseUrl = `${standalone_routes.positions}?contract_type_bots=${contract_type}`;

            // Use generateUrlWithRedirect to add redirect parameter and account_type from localStorage
            const urlWithRedirect = generateUrlWithRedirect(baseUrl);
            window.location.assign(urlWithRedirect);
        };

        botNotification(notification_message().bot_stop, {
            label: localize('Reports'),
            onClick: handleNotificationClick,
        });
    };

    onRunButtonClick = () => {
        let timer_counter = 1;
        if (window.sendRequestsStatistic) {
            performance.clearMeasures();
            // Log is sent every 10 seconds for 5 minutes
            this.timer = setInterval(() => {
                window.sendRequestsStatistic(true);
                performance.clearMeasures();
                if (timer_counter === 12) {
                    clearInterval(this.timer as NodeJS.Timeout);
                } else {
                    timer_counter++;
                }
            }, 10000);
        }
        const { summary_card } = this.root_store;
        const { client, ui } = this.core;
        const is_ios = mobileOSDetect() === 'iOS';
        this.dbot.unHighlightAllBlocks();
        if (!client.is_logged_in) {
            this.showLoginDialog();
            return;
        }

        // Synchronous validation — no longer blocks on strategy load (runs concurrently with bot init)
        const should_continue = this.root_store.analysis_trade.handleRunRequest();
        if (!should_continue) {
            return;
        }

        /**
         * Due to Apple's policy on cellular data usage in ios audioElement.play() should be initially called on
         * user action(e.g click/touch) to be downloaded, otherwise throws an error. Also it should be called
         * syncronously, so keep above await.
         */
        if (is_ios || isSafari()) this.preloadAudio();

        this.registerBotListeners();

        if (!this.dbot.shouldRunBot()) {
            this.unregisterBotListeners();
            return;
        }

        // Deferred chart sync — runs AFTER dbot.runBot() so it doesn't block first trade.
        // The bot doesn't need the chart to be synced to start executing trades.

        ui?.setAccountSwitcherDisabledMessage(
            localize(
                'Account switching is disabled while your bot is running. Please stop your bot before switching accounts.'
            )
        );
        runInAction(() => {
            this.setIsRunning(true);
            ui.setPromptHandler(true);
            this.toggleDrawer(true);
            this.run_id = `run-${Date.now()}`;
            this.saved_workspace_run_id = '';

            summary_card.clear();
            this.setContractStage(contract_stages.STARTING);
            this.dbot.runBot();
        });

        // Deferred chart sync — non-blocking, runs after bot has started initializing
        const { chart_store, dashboard } = this.root_store;
        if (
            chart_store &&
            dashboard &&
            dashboard.bot_builder_symbol &&
            chart_store.symbol !== dashboard.bot_builder_symbol
        ) {
            setTimeout(() => chart_store.onSymbolChange(dashboard.bot_builder_symbol!), 0);
        }
        this.setShowBotStopMessage(false);
    };

    onStopButtonClick = () => {
        this.is_contracy_buying_in_progress = false;
        const { is_multiplier } = this.root_store.summary_card;

        if (is_multiplier) {
            this.showStopMultiplierContractDialog();
        } else {
            this.stopBot();
        }
    };

    onStopBotClick = () => {
        const { is_multiplier } = this.root_store.summary_card;
        const { summary_card } = this.root_store;

        if (is_multiplier) {
            this.showStopMultiplierContractDialog();
        } else {
            this.stopBot();
            summary_card.clear();
            this.setShowBotStopMessage(true);
        }
    };

    stopBot = () => {
        const { ui } = this.core;

        this.dbot.stopBot();

        // Trading Lab automation tools (Over/Under Automation, Hybrid
        // Automation, Digit Trading Automation, ...) run OUTSIDE the Blockly
        // engine, so `dbot.stopBot()` above cannot stop them. This additive
        // event lets the active surface (e.g. the Digit Trading Lab) stop
        // ITS running tool through its own established lifecycle, while
        // Blockly bots are unaffected (no other listener exists).
        observer.emit('bot.stop_requested');

        ui.setPromptHandler(false);

        if (this.error_type) {
            // when user click stop button when there is a error but bot is retrying
            this.setContractStage(contract_stages.NOT_RUNNING);
            ui.setAccountSwitcherDisabledMessage();
            this.setIsRunning(false);
        } else if (this.has_open_contract) {
            // when user click stop button when bot is running
            this.setContractStage(contract_stages.IS_STOPPING);
        } else {
            // when user click stop button before bot start running
            this.setContractStage(contract_stages.NOT_RUNNING);
            this.unregisterBotListeners();
            ui.setAccountSwitcherDisabledMessage();
            this.setIsRunning(false);
        }

        if (this.error_type) {
            this.error_type = undefined;
        }

        if (this.timer) {
            clearInterval(this.timer);
        }
        if (window.sendRequestsStatistic) {
            window.sendRequestsStatistic(true);
            performance.clearMeasures();
        }
    };

    onClearStatClick = () => {
        this.showClearStatDialog();
    };

    clearStat = () => {
        const { summary_card, journal, transactions } = this.root_store;

        this.setIsRunning(false);
        this.setHasOpenContract(false);
        this.clear();
        journal.clear();
        summary_card.clear();
        transactions.clear();
        this.setContractStage(contract_stages.NOT_RUNNING);
    };

    toggleStatisticsInfoModal = () => {
        this.is_statistics_info_modal_open = !this.is_statistics_info_modal_open;
    };

    toggleDrawer = (is_open: boolean) => {
        this.is_drawer_open = is_open;
    };

    setActiveTabIndex = (index: number) => {
        this.active_index = index;
    };

    onCloseDialog = () => {
        this.is_dialog_open = false;
    };

    stopMyBot = () => {
        const { summary_card, quick_strategy } = this.root_store;
        const { ui } = this.core;
        const { toggleStopBotDialog } = quick_strategy;

        ui.setPromptHandler(false);
        this.dbot.terminateBot();
        this.onCloseDialog();
        summary_card.clear();
        toggleStopBotDialog();
        if (this.timer) {
            clearInterval(this.timer);
        }
        if (window.sendRequestsStatistic) {
            window.sendRequestsStatistic(true);
            performance.clearMeasures();
        }
    };

    closeMultiplierContract = () => {
        const { quick_strategy } = this.root_store;
        const { toggleStopBotDialog } = quick_strategy;

        this.onClickSell();
        this.stopBot();
        this.onCloseDialog();
        toggleStopBotDialog();
    };

    showStopMultiplierContractDialog = () => {
        const { summary_card } = this.root_store;
        const { ui } = this.core;

        this.onOkButtonClick = () => {
            ui.setPromptHandler(false);
            this.dbot.terminateBot();
            if (this.timer) {
                clearInterval(this.timer);
            }
            if (window.sendRequestsStatistic) {
                window.sendRequestsStatistic(true);
                performance.clearMeasures();
            }
            this.onCloseDialog();
            summary_card.clear();
        };
        this.onCancelButtonClick = () => {
            this.onClickSell();
            this.stopBot();
            this.onCloseDialog();
        };
        this.dialog_options = {
            title: localize('Keep your current contract?'),
            message: helpers.keep_current_contract,
            ok_button_text: localize('Keep my contract'),
            cancel_button_text: localize('Close my contract'),
        };
        this.is_dialog_open = true;
    };

    showLoginDialog = async () => {
        // Fetch affiliate link from database (with fallback)
        let affiliateLink = DEFAULT_AFFILIATE_LINK;
        try {
            const dbLink = await getAffiliateLinkFromDatabase();
            if (dbLink) {
                affiliateLink = dbLink;
            }
        } catch (error) {
            console.error('Failed to fetch affiliate link:', error);
        }

        // Only allow closing through the buttons
        this.onOkButtonClick = () => {
            window.location.href = affiliateLink;
            this.is_dialog_open = false;
        };
        this.onCancelButtonClick = () => {
            this.is_dialog_open = false;
        };
        this.dialog_options = {
            title: localize('You are not logged in'),
            message: localize('Please log in or sign up to start trading with us.'),
            ok_button_text: localize('Sign up'),
            cancel_button_text: localize('Log in'),
            dismissable: false,
            is_closed_on_cancel: false,
        };
        this.is_dialog_open = true;
    };

    showRealAccountDialog = () => {
        this.onOkButtonClick = this.onCloseDialog;
        this.onCancelButtonClick = null;
        this.dialog_options = {
            title: localize("Deriv Bot isn't quite ready for real accounts"),
            message: localize('Please switch to your demo account to run your Deriv Bot.'),
        };
        this.is_dialog_open = true;
    };

    showClearStatDialog = () => {
        this.onOkButtonClick = () => {
            this.clearStat();
            this.onCloseDialog();
        };
        this.onCancelButtonClick = this.onCloseDialog;
        this.dialog_options = {
            title: localize('Are you sure?'),
            message: localize(
                'This will clear all data in the summary, transactions, and journal panels. All counters will be reset to zero.'
            ),
        };
        this.is_dialog_open = true;
    };

    showIncompatibleStrategyDialog = () => {
        this.onOkButtonClick = this.onCloseDialog;
        this.onCancelButtonClick = null;
        this.dialog_options = {
            title: localize('Import error'),
            message: localize('This strategy is currently not compatible with Deriv Bot.'),
        };
        this.is_dialog_open = true;
    };

    showContractUpdateErrorDialog = (message?: string) => {
        this.onOkButtonClick = this.onCloseDialog;
        this.onCancelButtonClick = null;
        this.dialog_options = {
            title: localize('Contract Update Error'),
            message,
        };
        this.is_dialog_open = true;
    };

    registerBotListeners = () => {
        const { summary_card, transactions } = this.root_store;

        observer.register('bot.running', this.onBotRunningEvent);
        observer.register('bot.sell', this.onBotSellEvent);
        observer.register('bot.stop', this.onBotStopEvent);
        observer.register('bot.bot_ready', this.onBotReadyEvent);
        observer.register('bot.click_stop', this.onStopButtonClick);
        observer.register('bot.trade_again', this.onBotTradeAgain);
        observer.register('contract.status', this.onContractStatusEvent);
        observer.register('bot.contract', this.onBotContractEvent);
        observer.register('bot.contract', summary_card.onBotContractEvent);
        observer.register('bot.contract', transactions.onBotContractEvent);
        observer.register('Error', this.onError);
        observer.register('bot.recoverOpenPositionLimitExceeded', this.OpenPositionLimitExceededEvent);
    };

    OpenPositionLimitExceededEvent = () => (this.is_contracy_buying_in_progress = true);

    // registerReactions logic aligned with protrades (official source)
    registerReactions = () => {
        const { client, common } = this.core;
        // eslint-disable-next-line prefer-const
        let disposeIsSocketOpenedListener: (() => void) | undefined, disposeLogoutListener: (() => void) | undefined;

        const registerIsSocketOpenedListener = () => {
            // TODO: fix notifications
            if (common.is_socket_opened) {
                disposeIsSocketOpenedListener = reaction(
                    () => client.loginid,
                    loginid => {
                        if (loginid && this.is_running) {
                            // TODO: fix notifications
                            // notifications.addNotificationMessage(switch_account_notification());
                        }
                        this.dbot.terminateBot();
                        this.unregisterBotListeners();
                    }
                );
            } else if (typeof disposeLogoutListener === 'function') {
                disposeLogoutListener();
            }
        };

        registerIsSocketOpenedListener();

        disposeLogoutListener = reaction(
            () => common.is_socket_opened,
            () => registerIsSocketOpenedListener()
        );

        const disposeStopBotListener = reaction(
            () => !this.is_running,
            () => {
                if (!this.is_running) this.setContractStage(contract_stages.NOT_RUNNING);
            }
        );

        // Sync external MM state to window.BinaryBotExternalMM for the trade engine
        const disposeExternalMMListener = reaction(
            () => ({
                mode: this.external_mm_mode,
                value: this.external_mm_value,
                active: this.external_mm_active,
            }),
            ({ mode, value, active }) => {
                const isActive = active && mode !== 'default';
                const signature = `${mode}:${value}:${isActive}`;
                const previous = (window as any).BinaryBotExternalMM;
                (window as any).BinaryBotExternalMM = {
                    mode,
                    value,
                    active: isActive,
                    signature,
                    currentStake: previous?.signature === signature ? previous.currentStake || null : null,
                };
            },
            { fireImmediately: true }
        );

        return () => {
            if (typeof disposeIsSocketOpenedListener === 'function') {
                disposeIsSocketOpenedListener();
            }

            if (typeof disposeLogoutListener === 'function') {
                disposeLogoutListener();
            }

            if (typeof disposeStopBotListener === 'function') {
                disposeStopBotListener();
            }

            if (typeof disposeExternalMMListener === 'function') {
                disposeExternalMMListener();
            }
        };
    };

    onBotRunningEvent = () => {
        this.setHasOpenContract(true);

        // prevent new version update
        const ignore_new_version = new Event('IgnorePWAUpdate');
        document.dispatchEvent(ignore_new_version);
    };

    onBotSellEvent = () => {
        this.is_sell_requested = true;
    };

    onBotStopEvent = () => {
        // Auto-deactivate external MM when bot stops
        this.deactivateExternalMM();

        const { summary_card } = this.root_store;
        const { ui } = this.core;
        const indicateBotStopped = () => {
            this.error_type = undefined;
            this.setContractStage(contract_stages.NOT_RUNNING);
            ui.setAccountSwitcherDisabledMessage();
            this.unregisterBotListeners();
        };
        if (this.error_type === ErrorTypes.RECOVERABLE_ERRORS) {
            // Bot should indicate it started in below cases:
            // - When error happens it's a recoverable error
            const { shouldRestartOnError = false, timeMachineEnabled = false } =
                this.dbot?.interpreter?.bot?.tradeEngine?.options ?? {};
            const is_bot_recoverable = shouldRestartOnError || timeMachineEnabled;

            if (is_bot_recoverable) {
                this.error_type = undefined;
                this.setContractStage(contract_stages.PURCHASE_SENT);
            } else {
                this.setIsRunning(false);
                indicateBotStopped();
            }
        } else if (this.error_type === ErrorTypes.UNRECOVERABLE_ERRORS) {
            // Bot should indicate it stopped in below cases:
            // - When error happens and it's an unrecoverable error
            this.setIsRunning(false);
            indicateBotStopped();
        } else if (this.has_open_contract) {
            // Bot should indicate the contract is closed in below cases:
            // - When bot was running and an error happens
            this.error_type = undefined;
            this.is_sell_requested = false;
            this.setContractStage(contract_stages.CONTRACT_CLOSED);
            ui.setAccountSwitcherDisabledMessage();
            this.unregisterBotListeners();
        }

        this.setHasOpenContract(false);

        summary_card.clearContractUpdateConfigValues();

        // listen for new version update
        const listen_new_version = new Event('ListenPWAUpdate');
        document.dispatchEvent(listen_new_version);
    };

    onBotReadyEvent = () => {
        if (this.has_open_contract || this.contract_stage === contract_stages.STARTING) {
            this.setContractStage(contract_stages.RUNNING);
        } else {
            this.setIsRunning(false);
        }
        observer.unregisterAll('bot.bot_ready');
    };

    onBotTradeAgain = (is_trade_again: boolean) => {
        if (!is_trade_again) {
            this.stopBot();
        }
    };

    onContractStatusEvent = (contract_status: TContractState) => {
        switch (contract_status.id) {
            case 'contract.purchase_sent': {
                this.setContractStage(contract_stages.PURCHASE_SENT);
                break;
            }
            case 'contract.purchase_received': {
                this.is_contracy_buying_in_progress = false;
                this.setContractStage(contract_stages.PURCHASE_RECEIVED);
                if (this.run_id && this.saved_workspace_run_id !== this.run_id) {
                    const successful_run_id = this.run_id;
                    this.saved_workspace_run_id = successful_run_id;
                    void Promise.resolve(this.dbot.saveRecentWorkspace({ force: true, mark_as_used: true })).catch(
                        () => {
                            if (this.saved_workspace_run_id === successful_run_id) this.saved_workspace_run_id = '';
                        }
                    );
                }
                break;
            }
            case 'contract.purchase_failed': {
                this.is_contracy_buying_in_progress = false;
                this.setHasOpenContract(false);
                this.setContractStage(contract_stages.NOT_RUNNING);
                this.setIsRunning(false);
                break;
            }
            case 'contract.sold': {
                this.is_sell_requested = false;
                this.setContractStage(contract_stages.CONTRACT_CLOSED);
                break;
            }
            default:
                break;
        }
    };

    onClickSell = (contract_id?: number) => {
        const { is_multiplier } = this.root_store.summary_card;

        if (is_multiplier) {
            this.setContractStage(contract_stages.IS_STOPPING);
        }

        // Preferred path — the bot interpreter (Bot Builder contracts).
        try {
            const bot_interface = this.dbot.interpreter?.bot?.getInterface?.();
            if (bot_interface) {
                bot_interface.sellAtMarket();
                return;
            }
        } catch {
            // No interpreter/bot (e.g. Digit Trading Lab contracts) — fall
            // through to the direct API sell below.
        }
        // Direct sell for contracts purchased WITHOUT a bot interpreter
        // (Digit Trading Lab etc.): sells the requested contract, or the
        // summary's current contract when no id was passed. Uses the real
        // Deriv sell endpoint with real responses only.
        const sell_target = contract_id ?? this.root_store.summary_card.contract_id;
        if (sell_target) {
            void api_base?.api
                ?.send({ sell: sell_target, price: 0 })
                .then((response: { error?: { message?: string; code?: string } }) => {
                    if (response?.error) {
                        this.root_store.journal.pushMessage(
                            `Sell rejected: ${response.error.message || response.error.code || 'unknown error'}`,
                            MessageTypes.NOTIFY,
                            ''
                        );
                    }
                })
                .catch(() => {
                    this.root_store.journal.pushMessage('Sell failed — network error.', MessageTypes.NOTIFY, '');
                });
        }
    };

    /**
     * MASTER PRECISION AUDIT §5 — direct market sell for an EXPLICIT contract
     * id. Unlike onClickSell, this NEVER routes through the bot interpreter's
     * sellAtMarket — the request always targets the given contract id, so a
     * loaded Bot Builder's active contract can never be sold by mistake from
     * another surface. Same real Deriv endpoint ({ sell, price: 0 }) and the
     * same journal-logged rejections as the drawer's own sell path.
     */
    sellContractById = (contract_id?: number | string | null) => {
        const sell_target = Number(contract_id);
        if (!Number.isFinite(sell_target) || sell_target <= 0) return;
        void api_base?.api
            ?.send({ sell: sell_target, price: 0 })
            .then((response: { error?: { message?: string; code?: string } }) => {
                if (response?.error) {
                    this.root_store.journal.pushMessage(
                        `Sell rejected: ${response.error.message || response.error.code || 'unknown error'}`,
                        MessageTypes.NOTIFY,
                        ''
                    );
                }
            })
            .catch(() => {
                this.root_store.journal.pushMessage('Sell failed — network error.', MessageTypes.NOTIFY, '');
            });
    };

    clear = () => {
        observer.emit('statistics.clear');
    };

    onBotContractEvent = (data: { is_sold?: boolean }) => {
        if (data?.is_sold) {
            this.is_sell_requested = false;
            this.setContractStage(contract_stages.CONTRACT_CLOSED);
        }
    };

    onError = (data: { error: any }) => {
        // data.error for API errors, data for code errors
        const error = data.error || data;
        if (unrecoverable_errors.includes(error.code)) {
            this.root_store.summary_card.clear();
            this.error_type = ErrorTypes.UNRECOVERABLE_ERRORS;
        } else {
            this.error_type = ErrorTypes.RECOVERABLE_ERRORS;
        }

        const error_message = error?.message;
        this.showErrorMessage(error_message);
    };

    showErrorMessage = (data: string | Error) => {
        const { journal } = this.root_store;
        const { ui } = this.core;
        journal.onError(data);
        if (journal.journal_filters.some(filter => filter === MessageTypes.ERROR)) {
            this.toggleDrawer(true);
            this.setActiveTabIndex(run_panel.JOURNAL);
            ui.setPromptHandler(false);
        } else {
            // TODO: fix notifications
            // notifications.addNotificationMessage(journalError(this.switchToJournal));
            // notifications.removeNotificationMessage({ key: 'bot_error' });
        }
    };

    switchToJournal = () => {
        const { journal } = this.root_store;
        journal.journal_filters.push(MessageTypes.ERROR);
        this.setActiveTabIndex(run_panel.JOURNAL);
        this.toggleDrawer(true);

        // TODO: fix notifications
        // notifications.toggleNotificationsModal();
        // notifications.removeNotificationByKey({ key: 'bot_error' });
    };

    // Listener teardown ported from protrades; selective bot.contract unregister kept for scanner-trade-store
    unregisterBotListeners = () => {
        const { summary_card, transactions } = this.root_store;

        observer.unregisterAll('bot.running');
        observer.unregisterAll('bot.sell');
        observer.unregisterAll('bot.stop');
        observer.unregisterAll('bot.bot_ready');
        observer.unregisterAll('bot.click_stop');
        observer.unregisterAll('bot.trade_again');
        observer.unregisterAll('contract.status');
        observer.unregisterAll('bot.recoverOpenPositionLimitExceeded');
        observer.unregister('bot.contract', this.onBotContractEvent);
        observer.unregister('bot.contract', summary_card.onBotContractEvent);
        observer.unregister('bot.contract', transactions.onBotContractEvent);
        observer.unregisterAll('Error');
    };

    setContractStage = (contract_stage: TContractStage) => {
        this.contract_stage = contract_stage;
    };

    setHasOpenContract = (has_open_contract: boolean) => {
        this.has_open_contract = has_open_contract;
    };

    setIsRunning = (is_running: boolean) => {
        this.is_running = is_running;
    };

    onMount = () => {
        const { journal } = this.root_store;
        observer.register('ui.log.error', this.showErrorMessage);
        observer.register('ui.log.notify', journal.onNotify);
        observer.register('ui.log.success', journal.onLogSuccess);
        observer.register('client.invalid_token', this.handleInvalidToken);
    };

    onUnmount = () => {
        const { journal, summary_card, transactions } = this.root_store;

        if (!this.is_running) {
            this.unregisterBotListeners();
            this.disposeReactionsFn();
            journal.disposeReactionsFn();
            summary_card.disposeReactionsFn();
            transactions.disposeReactionsFn();
        }

        observer.unregisterAll('ui.log.error');
        observer.unregisterAll('ui.log.notify');
        observer.unregisterAll('ui.log.success');
        observer.unregisterAll('client.invalid_token');
    };

    handleInvalidToken = async () => {
        this.setActiveTabIndex(run_panel.SUMMARY);
    };

    preloadAudio = () => {
        const strategy_sounds = this.dbot.getStrategySounds() as string[];

        strategy_sounds.forEach((sound: string) => {
            const audioElement = document.getElementById(sound) as HTMLAudioElement | null;
            if (!audioElement) return;
            audioElement.muted = true;
            audioElement.play().catch(() => {
                // suppressing abort error, thrown on immediate .pause()
            });
            audioElement.pause();
            audioElement.muted = false;
        });
    };

    // ─── External Money Management ───
    //
    // Interaction model:
    //   Not running           → click cycles modes, value editable
    //   Running + default     → click cycles modes
    //   Running + non-default + NOT active → click ACTIVATES (engine applies MM every trade)
    //   Running + non-default + ACTIVE     → click DEACTIVATES (resets to base stake)
    //   While ACTIVE          → cycling is LOCKED

    cycleExternalMM = () => {
        // Cannot cycle while bot is running or MM is actively applying trades
        if (this.is_running || this.external_mm_active) return;
        const idx = MM_MODE_CYCLE.indexOf(this.external_mm_mode);
        const next = MM_MODE_CYCLE[(idx + 1) % MM_MODE_CYCLE.length];
        this.external_mm_mode = next;
        // Auto-fill default value for the new mode
        if (next !== 'default' && MM_MODE_DEFAULTS[next] !== undefined) {
            this.external_mm_value = MM_MODE_DEFAULTS[next];
        }
    };

    setExternalMMValue = (val: number) => {
        this.external_mm_value = val;
    };

    /**
     * Activate: user clicked the MM label while bot is running + non-default mode.
     * The trade engine will now apply the MM system on every subsequent trade.
     */
    activateExternalMM = () => {
        if (this.external_mm_mode === 'default') return;
        this.external_mm_active = true;
        // Reset accumulated stake so engine starts fresh from base
        const ext = (window as any).BinaryBotExternalMM;
        if (ext) ext.currentStake = null;
    };

    /**
     * Deactivate: user clicked again while active, or bot stopped.
     * Next trade uses the original Blockly amount (base stake).
     */
    deactivateExternalMM = () => {
        this.external_mm_active = false;
        const ext = (window as any).BinaryBotExternalMM;
        if (ext) ext.currentStake = null;
    };

    resetExternalMM = () => {
        this.external_mm_mode = 'default';
        this.external_mm_value = 2;
        this.external_mm_active = false;
        (window as any).BinaryBotExternalMM = {
            mode: 'default',
            value: 2,
            active: false,
            signature: 'default:2:false',
            currentStake: null,
        };
    };
}

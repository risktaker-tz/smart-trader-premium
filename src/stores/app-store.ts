import { action, makeObservable, reaction } from 'mobx';
import { api_base, ApiHelpers, DBot, runIrreversibleEvents } from '@/external/bot-skeleton';
import { setCurrency } from '@/external/bot-skeleton/scratch/utils';
import { TApiHelpersStore } from '@/types/stores.types';
import type { TStores } from '@deriv/stores/types';
import type { BlocklyBlock, BlocklyEvent, BlocklyEvents, BlocklyWorkspace } from '@/types/blockly.types';
import RootStore from './root-store';

// Runtime-only Blockly members that are not part of the static Blockly type
// shims but are present on the injected workspace/block/event objects.
type TBlocklyWorkspaceRuntime = BlocklyWorkspace & {
    save_workspace_interval?: ReturnType<typeof setInterval>;
};

type TBlocklyBlockRuntime = BlocklyBlock & {
    isDescendantOf: (type: string) => boolean;
    category_?: string;
};

type TBlocklyEventsRuntime = BlocklyEvents & {
    BlockCreate: new (block: BlocklyBlock) => BlocklyEvent;
};

type TBlocklyRuntime = typeof window.Blockly & {
    hideChaff: (allow_toolbox: boolean) => void;
};

// The ApiHelpers JS singleton's `instance` getter is inferred as `null` by
// TypeScript; describe the helpers it actually exposes at runtime.
type TApiHelpersRuntime = {
    instance?: {
        active_symbols?: { retrieveActiveSymbols: (should_refresh: boolean) => Promise<unknown> };
        contracts_for?: { disposeCache: () => void };
    };
};

// Structural subset of the root store handed to DBot.initWorkspace — not a
// full RootStore (see setDBotEngineStores).
type TDbotEngineStore = {
    client: TStores['client'];
    common: TStores['common'];
    flyout: RootStore['flyout'];
    toolbar: RootStore['toolbar'];
    save_modal: RootStore['save_modal'];
    dashboard: RootStore['dashboard'];
    load_modal: RootStore['load_modal'];
    run_panel: RootStore['run_panel'];
    setLoading: RootStore['blockly_store']['setLoading'];
    setContractUpdateConfig: RootStore['summary_card']['setContractUpdateConfig'];
    handleFileChange: RootStore['load_modal']['handleFileChange'];
    is_mobile: TStores['ui']['is_mobile'];
};

export default class AppStore {
    root_store: RootStore;
    core: TStores;
    dbot_store: TDbotEngineStore | null;
    api_helpers_store: TApiHelpersStore | null;
    timer: ReturnType<typeof setInterval> | null;
    disposeReloadOnLanguageChangeReaction: unknown;
    disposeCurrencyReaction: unknown;
    disposeSwitchAccountListener: unknown;

    disposeResidenceChangeReaction: unknown;

    constructor(root_store: RootStore, core: TStores) {
        makeObservable(this, {
            onMount: action,
            onUnmount: action,
            registerCurrencyReaction: action,
            registerOnAccountSwitch: action,

            registerResidenceChangeReaction: action,
            setDBotEngineStores: action,
            onClickOutsideBlockly: action,
        });

        this.root_store = root_store;
        this.core = core;
        this.dbot_store = null;
        this.api_helpers_store = null;
        this.timer = null;
    }

    onMount = async () => {
        const { blockly_store, run_panel } = this.root_store;
        const { ui } = this.core;

        let timer_counter = 1;

        this.timer = setInterval(() => {
            if (window.sendRequestsStatistic) {
                window.sendRequestsStatistic(false);
                performance.clearMeasures();
                if (timer_counter === 6 || run_panel?.is_running) {
                    if (this.timer) clearInterval(this.timer);
                } else {
                    timer_counter++;
                }
            }
        }, 10000);

        if (!this.dbot_store) return;

        blockly_store.setLoading(true);
        await DBot.initWorkspace('/', this.dbot_store, this.api_helpers_store, ui.is_mobile, false);

        blockly_store.setContainerSize();
        blockly_store.setLoading(false);

        this.registerCurrencyReaction.call(this);
        this.registerOnAccountSwitch.call(this);

        this.registerResidenceChangeReaction.call(this);

        window.addEventListener('click', this.onClickOutsideBlockly);

        blockly_store.getCachedActiveTab();
    };

    onUnmount = () => {
        DBot.terminateBot();
        DBot.terminateConnection();
        if (window.Blockly?.derivWorkspace) {
            clearInterval((window.Blockly?.derivWorkspace as TBlocklyWorkspaceRuntime).save_workspace_interval);
            window.Blockly.derivWorkspace?.dispose();
        }
        if (typeof this.disposeReloadOnLanguageChangeReaction === 'function') {
            this.disposeReloadOnLanguageChangeReaction();
        }
        if (typeof this.disposeCurrencyReaction === 'function') {
            this.disposeCurrencyReaction();
        }
        if (typeof this.disposeSwitchAccountListener === 'function') {
            this.disposeSwitchAccountListener();
        }

        if (typeof this.disposeResidenceChangeReaction === 'function') {
            this.disposeResidenceChangeReaction();
        }

        window.removeEventListener('click', this.onClickOutsideBlockly);

        // Ensure account switch is re-enabled.
        // TODO: fix
        const { ui } = this.core;

        ui.setAccountSwitcherDisabledMessage();
        ui.setPromptHandler(false);

        if (this.timer) clearInterval(this.timer);
        performance.clearMeasures();
    };

    registerCurrencyReaction = () => {
        // Syncs all trade options blocks' currency with the client's active currency.
        this.disposeCurrencyReaction = reaction(
            () => this.core.client.currency,
            () => {
                if (!window.Blockly?.derivWorkspace) return;

                const trade_options_blocks = window.Blockly?.derivWorkspace
                    .getAllBlocks()
                    .filter(
                        b =>
                            b.type === 'trade_definition_tradeoptions' ||
                            b.type === 'trade_definition_multiplier' ||
                            b.type === 'trade_definition_accumulator' ||
                            ((b as TBlocklyBlockRuntime).isDescendantOf('trade_definition_multiplier') &&
                                (b as TBlocklyBlockRuntime).category_ === 'trade_parameters')
                    );

                trade_options_blocks.forEach(trade_options_block => setCurrency(trade_options_block));
            }
        );
    };

    registerOnAccountSwitch = () => {
        this.disposeSwitchAccountListener = reaction(
            () => this.root_store.common?.is_socket_opened,
            is_socket_opened => {
                if (!is_socket_opened) return;
                this.api_helpers_store = {
                    server_time: this.root_store.common.server_time,
                    ws: api_base.api,
                };

                if (!ApiHelpers?.instance) {
                    ApiHelpers.setInstance(this.api_helpers_store);
                }

                this.showDigitalOptionsMaltainvestError();

                const active_symbols = (ApiHelpers as unknown as TApiHelpersRuntime)?.instance?.active_symbols;
                const contracts_for = (ApiHelpers as unknown as TApiHelpersRuntime)?.instance?.contracts_for;

                if (ApiHelpers?.instance && active_symbols && contracts_for) {
                    if (window.Blockly?.derivWorkspace) {
                        active_symbols?.retrieveActiveSymbols(true).then(() => {
                            contracts_for.disposeCache();
                            window.Blockly?.derivWorkspace!
                                .getAllBlocks()
                                .filter(block => block.type === 'trade_definition_market')
                                .forEach(block => {
                                    runIrreversibleEvents(() => {
                                        const fake_create_event = new (window.Blockly.Events as TBlocklyEventsRuntime)
                                            .BlockCreate(block);
                                        window.Blockly.Events.fire(fake_create_event);
                                    });
                                });
                        });
                    }
                    DBot.initializeInterpreter();
                }
            }
        );
    };

    registerResidenceChangeReaction = () => {
        // Country code no longer available from removed get_settings API
        // Previously set up residence change reaction here
    };

    showDigitalOptionsMaltainvestError = () => {
        // Legacy residence warning is handled by Deriv/backend now. Keep this
        // method for older reactions so account setup and bot startup do not crash.
    };

    setDBotEngineStores = () => {
        const { flyout, toolbar, save_modal, dashboard, load_modal, run_panel, blockly_store, summary_card } =
            this.root_store;
        const { client, common } = this.core;
        const { handleFileChange } = load_modal;
        const { setLoading } = blockly_store;
        const { setContractUpdateConfig } = summary_card;
        const {
            ui: { is_mobile },
        } = this.core;

        this.dbot_store = {
            client,
            flyout,
            toolbar,
            save_modal,
            dashboard,
            load_modal,
            run_panel,
            setLoading,
            setContractUpdateConfig,
            handleFileChange,
            is_mobile,
            common,
        };

        this.api_helpers_store = {
            server_time: this.core.common.server_time,
            ws: api_base.api,
        };
    };

    onClickOutsideBlockly = (event: Event) => {
        if (document.querySelector('.injectionDiv')) {
            const path =
                (event as Event & { path: Element[] }).path ||
                ((event.composedPath && event.composedPath()) as Element[]);
            const is_click_outside_blockly = !path.some(
                (el: Element) => el.classList && el.classList.contains('injectionDiv')
            );

            if (is_click_outside_blockly) {
                (window.Blockly as TBlocklyRuntime)?.hideChaff(/* allowToolbox */ false);
            }
        }
    };
}

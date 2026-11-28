import { action, computed, makeObservable, observable, reaction } from 'mobx';
import {
    getIndicativePrice,
    isAccumulatorContract,
    isEqualObject,
    isMultiplierContract,
    Validator,
} from '@/components/shared';
import { TContractInfo } from '@/components/summary/summary-card.types';
import { getValidationRules, TValidationRuleIndex, TValidationRules } from '@/constants/contract';
import { contract_stages } from '@/constants/contract-stage';
import { api_base } from '@/external/bot-skeleton';
import { getContractUpdateConfig } from '@/utils/multiplier';
import { ProposalOpenContract, UpdateContractResponse } from '@deriv/api-types';
import { TStores } from '@deriv/stores/types';
import RootStore from './root-store';

type TLimitOrder = {
    take_profit?: number;
    stop_loss?: number;
};

type TMovements = {
    profit?: number;
    indicative?: number;
};

export default class SummaryCardStore {
    root_store: RootStore;
    core: TStores;
    disposeReactionsFn: () => void | null;
    disposeSwitchAcountListener: (() => void | null) | undefined;
    contract_info: ProposalOpenContract | null = null;
    is_loading = false;
    indicative_movement = '';
    profit_movement = '';
    // EVERY contract the bot reports, newest last — keyed by contract id
    // (matched on update, removed on settlement). Multi-contract scenarios
    // (hedge legs, overlapping purchases) keep ONE entry per contract, so
    // the Summary drawer can show every active contract instead of only
    // the most recent one. The primary card keeps rendering
    // `contract_info` exactly as before.
    contracts: TContractInfo[] = [];

    validation_errors: Partial<Record<TValidationRuleIndex, string[]>> = {};
    validation_rules: TValidationRules = getValidationRules();

    // Multiplier contract update config
    contract_update_take_profit?: number | string | null = null;
    contract_update_stop_loss?: number | string | null = null;
    has_contract_update_take_profit = false;
    has_contract_update_stop_loss = false;
    contract_update_config = {};
    profit_loss?: number = 0;
    contract_id?: string | null = null;
    profit?: number = 0;
    indicative?: number = 0;
    is_bot_running?: boolean = false;

    constructor(root_store: RootStore, core: TStores) {
        makeObservable(this, {
            contract_info: observable,
            contracts: observable,
            indicative_movement: observable,
            profit_movement: observable,
            validation_errors: observable,
            validation_rules: observable,
            contract_update_take_profit: observable,
            contract_update_stop_loss: observable,
            has_contract_update_take_profit: observable,
            has_contract_update_stop_loss: observable,
            is_bot_running: observable,
            contract_update_config: observable,
            contract_id: observable,
            profit: observable,
            indicative: observable,
            is_contract_completed: computed,
            is_contract_loading: computed,
            is_contract_inactive: computed,
            is_multiplier: computed,
            active_contracts: computed,
            other_active_contracts: computed,
            clear: action.bound,
            clearContractUpdateConfigValues: action.bound,
            getLimitOrder: action.bound,
            onBotContractEvent: action.bound,
            onChange: action.bound,
            populateContractUpdateConfig: action.bound,
            setContractUpdateConfig: action.bound,
            setIsBotRunning: action.bound,
            updateLimitOrder: action.bound,
            setValidationErrorMessages: action,
            validateProperty: action,
            registerReactions: action.bound,
        });

        this.root_store = root_store;
        this.core = core;
        this.disposeReactionsFn = this.registerReactions();
    }

    get is_contract_completed() {
        return (
            !!this.contract_info?.is_sold &&
            this.root_store.run_panel.contract_stage !== contract_stages.PURCHASE_RECEIVED
        );
    }

    get is_contract_loading() {
        return (
            (this.root_store.run_panel.is_running && this.contract_info === null) ||
            this.root_store.run_panel.contract_stage === contract_stages.PURCHASE_SENT ||
            this.root_store.run_panel.contract_stage === contract_stages.STARTING
        );
    }

    get is_contract_inactive() {
        return !this.contract_info && !this.is_loading;
    }

    get is_multiplier() {
        return isMultiplierContract(this.contract_info?.contract_type);
    }

    get is_accumulator() {
        return isAccumulatorContract(this.contract_info?.contract_type);
    }

    /** Every contract currently OPEN (not sold/expired), in purchase
     * order. */
    get active_contracts(): TContractInfo[] {
        return this.contracts.filter(
            contract => !contract.is_sold && !contract.is_expired && contract.status !== 'sold'
        );
    }

    /** Open contracts OTHER than the primary one — each is rendered as its
     * own card in the Summary drawer (multi-contract scenarios: hedge
     * legs, overlapping purchases — no leg is merged or hidden). */
    get other_active_contracts(): TContractInfo[] {
        const primary_key = String(this.contract_id ?? '');
        return this.active_contracts.filter(
            contract =>
                String((contract as TContractInfo).id ?? (contract as TContractInfo).contract_id ?? '') !== primary_key
        );
    }

    clear(should_unset_contract = true) {
        if (should_unset_contract) {
            this.contract_info = null;
            // A full reset (account switch / unrecoverable error) also
            // drops the multi-contract registry. The per-purchase
            // clear(false) path keeps it — other legs stay listed.
            this.contracts = [];
        }

        this.profit = 0;
        this.profit_loss = 0;
        this.indicative = 0;
        this.indicative_movement = '';
        this.profit_movement = '';
    }

    clearContractUpdateConfigValues() {
        if (this.contract_info) {
            const {
                contract_update_stop_loss,
                contract_update_take_profit,
                has_contract_update_stop_loss,
                has_contract_update_take_profit,
            } = getContractUpdateConfig(this.contract_info.limit_order);

            this.contract_update_stop_loss = contract_update_stop_loss;
            this.contract_update_take_profit = contract_update_take_profit;
            this.has_contract_update_stop_loss = has_contract_update_stop_loss;
            this.has_contract_update_take_profit = has_contract_update_take_profit;
        }
    }

    getLimitOrder() {
        const limit_order: TLimitOrder = {};
        // send positive take_profit to update or null to cancel
        limit_order.take_profit = this.has_contract_update_take_profit ? +(this.contract_update_take_profit ?? 0) : 0;
        // send positive stop_loss to update or null to cancel
        limit_order.stop_loss = this.has_contract_update_stop_loss ? +(this.contract_update_stop_loss ?? 0) : 0;

        return limit_order;
    }

    onBotContractEvent(contract: TContractInfo) {
        const { profit } = contract;
        const indicative = getIndicativePrice(contract as ProposalOpenContract);
        this.profit = profit;

        // Multi-contract registry: one entry per contract id. Open
        // contracts are added/updated in place; a settled emission removes
        // its entry (the result stays visible on the primary card and in
        // Transactions). Additive — the primary card logic below is
        // unchanged.
        const contract_key = String((contract as TContractInfo).id ?? (contract as TContractInfo).contract_id ?? '');
        if (contract_key) {
            const entry_index = this.contracts.findIndex(
                entry => String(entry.id ?? entry.contract_id ?? '') === contract_key
            );
            const is_open = !contract.is_sold && !contract.is_expired && contract.status !== 'sold';
            if (is_open) {
                if (entry_index >= 0) this.contracts[entry_index] = contract;
                else this.contracts.push(contract);
            } else if (entry_index >= 0) {
                this.contracts.splice(entry_index, 1);
            }
        }

        if (this.contract_id !== contract.id) {
            this.clear(false);
            this.contract_id = contract.id;
            this.indicative = indicative;
        }

        const movements: TMovements = { profit, indicative };

        Object.keys(movements).forEach(name => {
            const movement = movements[name as keyof TMovements];
            const current_movement = this[name as keyof TMovements];

            if (name in this && movement && movement !== current_movement) {
                this[`${name as keyof TMovements}_movement`] =
                    movement && movement > (this[name as keyof TMovements] || 0) ? 'profit' : 'loss';
            } else if (this[`${name as keyof TMovements}_movement`] !== '') {
                this.indicative_movement = '';
            }

            if (name === 'profit') this.profit_loss = movement;
            if (name === 'indicative') this.indicative = movement;
        });

        // TODO only add props that is being used
        this.contract_info = contract as ProposalOpenContract;
    }

    onChange({ name, value }: { name: TValidationRuleIndex; value: string | boolean }) {
        (this as unknown as Record<string, unknown>)[name] = value;
        this.validateProperty(name, value);
    }

    populateContractUpdateConfig(response: UpdateContractResponse) {
        const contract_update_config = getContractUpdateConfig(response?.contract_update);

        if (!isEqualObject(this.contract_update_config, contract_update_config)) {
            Object.assign(this, contract_update_config);
            this.contract_update_config = contract_update_config;

            const { contract_update, error } = response;
            if (this.contract_info && contract_update && !error) {
                this.contract_info.limit_order = Object.assign(this.contract_info?.limit_order || {}, contract_update);
            }
        }
    }

    setContractUpdateConfig(contract_update_take_profit?: number | null, contract_update_stop_loss?: number | null) {
        if (contract_update_take_profit && contract_update_stop_loss) {
            this.has_contract_update_take_profit = !!contract_update_take_profit;
            this.has_contract_update_stop_loss = !!contract_update_stop_loss;
            this.contract_update_take_profit = this.has_contract_update_take_profit
                ? +contract_update_take_profit
                : null;
            this.contract_update_stop_loss = this.has_contract_update_stop_loss ? +contract_update_stop_loss : null;
        }
    }

    /**
     * Sets the bot's running state based on whether the contract is still loading
     */
    setIsBotRunning() {
        if (!this.is_contract_loading) {
            this.is_bot_running = false;
            return;
        }

        const onTimeout = () => {
            if (this.is_contract_loading) {
                this.is_bot_running = true;
                this.root_store.run_panel.setContractStage(contract_stages.RUNNING);
            }
        };

        const timeout = setTimeout(onTimeout, 5000);
        return () => clearTimeout(timeout);
    }

    updateLimitOrder() {
        const limit_order = this.getLimitOrder();

        if (this.contract_info?.contract_id) {
            if (this.contract_info?.contract_id) {
                api_base.api
                    ?.send({
                        contract_update: 1,
                        contract_id: this.contract_info?.contract_id,
                        limit_order,
                    })
                    .then((response: UpdateContractResponse) => {
                        // Update contract store
                        this.populateContractUpdateConfig(response);
                    })
                    .catch((error: { error: Error }) => {
                        this.root_store.run_panel.showContractUpdateErrorDialog(error?.error?.message);
                    });
            }
        }
    }

    /**
     * Sets validation error messages for an observable property of the store
     *
     * @param {String} propertyName - The observable property's name
     * @param [{String}] messages - An array of strings that contains validation error messages for the particular property.
     *
     */
    setValidationErrorMessages(propertyName: TValidationRuleIndex, messages: string[]) {
        const is_different = () =>
            !!this.validation_errors[propertyName]!.filter(x => !messages.includes(x)).concat(
                messages.filter(x => !this.validation_errors[propertyName]!.includes(x))
            ).length;
        if (!this.validation_errors[propertyName] || is_different()) {
            this.validation_errors[propertyName] = messages;
        }
    }

    /**
     * Validates a particular property of the store
     *
     * @param {String} property - The name of the property in the store
     * @param {object} value    - The value of the property, it can be undefined.
     *
     */
    validateProperty(property: TValidationRuleIndex, value?: string | boolean) {
        const trigger = (this.validation_rules[property] as { trigger: string }).trigger;
        const inputs: Record<string, unknown> = { [property]: value !== undefined ? value : this[property] };
        const validation_rules: Record<string, unknown> = {
            [property]: (this.validation_rules[property] as { rules?: unknown[] }).rules || [],
        };

        if (!!trigger && Object.hasOwnProperty.call(this, trigger)) {
            inputs[trigger] = (this as Record<string, unknown>)[trigger];
            validation_rules[trigger] =
                (this.validation_rules[trigger as TValidationRuleIndex] as { rules?: unknown[] }).rules || [];
        }

        const validator = new Validator(inputs as unknown as Pick<this, keyof this>, validation_rules, this);

        validator.isPassed();

        Object.keys(inputs).forEach(key => {
            this.setValidationErrorMessages(key as TValidationRuleIndex, validator.errors.get(key));
        });
    }

    registerReactions() {
        const { client } = this.core;
        this.disposeSwitchAcountListener = reaction(
            () => client.loginid,
            () => this.clear()
        );

        return () => {
            if (typeof this.disposeSwitchAcountListener === 'function') {
                this.disposeSwitchAcountListener();
            }
        };
    }
}

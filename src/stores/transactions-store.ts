import { action, computed, makeObservable, observable, reaction } from 'mobx';
import { formatDate, isEnded } from '@/components/shared';
import { LogTypes } from '@/external/bot-skeleton';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { ProposalOpenContract } from '@deriv/api-types';
import { TPortfolioPosition, TStores } from '@deriv/stores/types';
import { TContractInfo } from '../components/summary/summary-card.types';
import { transaction_elements } from '../constants/transactions';
import { getStoredItemsByKey, getStoredItemsByUser, setStoredItemsByKey } from '../utils/session-storage';
import RootStore from './root-store';
import { recordBrowserJournalTrade } from '@/utils/premium/trading-journal-browser';
import { getTransactionIdentity } from './transaction-identity';

type TTransaction = {
    type: string;
    data?: string | TContractInfo;
};

type TElement = {
    [key: string]: TTransaction[];
};

export type TTransactionStatistics = {
    total_stake: number;
    total_payout: number;
    number_of_runs: number;
    won_contracts: number;
    lost_contracts: number;
    total_profit: number;
};

/**
 * THE authoritative drawer statistics reduction — the ONE implementation the
 * drawer's `statistics` getter renders. Pure function of the given records so
 * the exact same semantics can be applied to an explicitly scoped subset
 * (e.g. Bubble Lab's presentation-history boundary) without ever forking the
 * counting rules. Every consumer derives its totals through this function.
 */
export const computeTransactionStatistics = (transactions: TTransaction[]): TTransactionStatistics => {
    let total_runs = 0;
    // Filter out only contract transactions and remove dividers
    const trxs = transactions.filter(trx => trx.type === transaction_elements.CONTRACT && typeof trx.data === 'object');
    const statistics = trxs.reduce(
        (stats, { data }) => {
            const contract = data as TContractInfo;
            const profit = Number(contract.profit) || 0;
            const is_completed = contract.is_completed || false;
            const buy_price = Number(contract.buy_price) || 0;
            const payout = Number(contract.payout) || Number(contract.bid_price) || 0;
            const bid_price = Number(contract.bid_price) || 0;

            if (is_completed) {
                if (profit > 0) {
                    stats.won_contracts += 1;
                    stats.total_payout += payout ?? bid_price ?? 0;
                } else {
                    stats.lost_contracts += 1;
                }
                stats.total_profit += profit;
                stats.total_stake += buy_price;
                total_runs += 1;
            }
            return stats;
        },
        {
            lost_contracts: 0,
            number_of_runs: 0,
            total_profit: 0,
            total_payout: 0,
            total_stake: 0,
            won_contracts: 0,
        }
    );
    statistics.number_of_runs = total_runs;
    return statistics;
};

export default class TransactionsStore {
    root_store: RootStore;
    core: TStores;
    disposeReactionsFn: () => void;

    constructor(root_store: RootStore, core: TStores) {
        this.root_store = root_store;
        this.core = core;
        this.is_transaction_details_modal_open = false;
        this.disposeReactionsFn = this.registerReactions();

        makeObservable(this, {
            elements: observable,
            active_transaction_id: observable,
            recovered_completed_transactions: observable,
            recovered_transactions: observable,
            is_called_proposal_open_contract: observable,
            is_transaction_details_modal_open: observable,
            transactions: computed,
            onBotContractEvent: action.bound,
            pushTransaction: action.bound,
            clear: action.bound,
            registerReactions: action.bound,
            recoverPendingContracts: action.bound,
            updateResultsCompletedContract: action.bound,
            sortOutPositionsBeforeAction: action.bound,
            recoverPendingContractsById: action.bound,
        });
    }
    TRANSACTION_CACHE = 'transaction_cache';

    // `core` is assigned in the constructor body, i.e. after this field
    // initializer runs; the optional-chain already handles the undefined case.
    elements: TElement = getStoredItemsByUser(
        this.TRANSACTION_CACHE,
        (this as { core?: TStores }).core?.client?.loginid,
        []
    );
    active_transaction_id: null | number = null;
    recovered_completed_transactions: number[] = [];
    recovered_transactions: number[] = [];
    is_called_proposal_open_contract = false;
    is_transaction_details_modal_open = false;

    get transactions(): TTransaction[] {
        if (this.core?.client?.loginid) return this.elements[this.core?.client?.loginid] ?? [];
        return [];
    }

    get statistics(): TTransactionStatistics {
        return computeTransactionStatistics(this.transactions);
    }

    toggleTransactionDetailsModal = (is_open: boolean) => {
        this.is_transaction_details_modal_open = is_open;
    };

    onBotContractEvent(data: TContractInfo) {
        this.pushTransaction(data);
    }

    /**
     * MASTER PRECISION AUDIT §5 — resale eligibility refresh: one authoritative
     * `proposal_open_contract` read for an OPEN contract. The broker's own
     * answer (is_valid_to_sell, entry spot, indicative bid) is merged into the
     * EXISTING record through the identity-based in-place replace — the same
     * canonical record the drawer reads, never a duplicate, never a second
     * accounting model. Bounded one-shot read (no subscription).
     */
    async refreshContractEligibility(contract_id: number) {
        if (!contract_id || !api_base?.api) return;
        try {
            const response = (await api_base.api.send({
                proposal_open_contract: 1,
                contract_id,
            })) as Record<string, unknown>;
            if (response?.error) return;
            const contract = response?.proposal_open_contract as TContractInfo | undefined;
            if (!contract || typeof contract !== 'object') return;
            if (Number(contract.contract_id) !== Number(contract_id)) return;
            this.onBotContractEvent(contract);
        } catch {
            /* network hiccup — the next eligibility cycle retries */
        }
    }

    pushTransaction(data: TContractInfo) {
        const is_completed = isEnded(data as ProposalOpenContract);
        const { run_id } = this.root_store.run_panel;

        // Use accountID from contract data (set by broadcastContract with api_base.account_info.loginid)
        // With single source of truth, this WILL match client.loginid (no comparison needed)
        const current_account = (data.accountID || this.core?.client?.loginid) as string;

        const entry_spot =
            data.entry_tick_display_value ??
            (data as any).entry_spot_display_value ??
            (data as any).entry_spot ??
            (data as any).entry_tick;
        const exit_spot =
            data.exit_tick_display_value ??
            (data as any).exit_spot_display_value ??
            (data as any).exit_spot ??
            (data as any).exit_tick;

        const contract: TContractInfo & { exit_spot?: string | number } = {
            ...data,
            is_completed,
            run_id,
            date_start: formatDate(data.date_start, 'YYYY-M-D HH:mm:ss [GMT]'),
            entry_tick: entry_spot,
            entry_tick_time: data.entry_tick_time && formatDate(data.entry_tick_time, 'YYYY-M-D HH:mm:ss [GMT]'),
            exit_tick: exit_spot,
            exit_tick_time: data.exit_tick_time && formatDate(data.exit_tick_time, 'YYYY-M-D HH:mm:ss [GMT]'),
            entry_spot,
            exit_spot,
            profit: is_completed ? data.profit : 0,
        };

        if (!this.elements[current_account]) {
            this.elements = {
                ...this.elements,
                [current_account]: [],
            };
        }

        const same_contract_index = this.elements[current_account]?.findIndex(c => {
            if (typeof c.data === 'string') return false;
            return (
                c.type === transaction_elements.CONTRACT &&
                getTransactionIdentity(c.data) !== null &&
                getTransactionIdentity(c.data) === getTransactionIdentity(data)
            );
        });

        const previousElement = this.elements[current_account]?.[same_contract_index];
        const journalPurchaseSnapshot = typeof previousElement?.data === 'object' ? previousElement.data : undefined;
        if (same_contract_index === -1) {
            // Render a divider if the "run_id" for this contract is different.
            if (this.elements[current_account]?.length > 0) {
                const temp_contract = this.elements[current_account]?.[0];
                const is_contract = temp_contract.type === transaction_elements.CONTRACT;
                const is_new_run =
                    is_contract &&
                    typeof temp_contract.data === 'object' &&
                    contract.run_id !== temp_contract?.data?.run_id;

                if (is_new_run) {
                    this.elements[current_account]?.unshift({
                        type: transaction_elements.DIVIDER,
                        data: contract.run_id,
                    });
                }
            }

            this.elements[current_account]?.unshift({
                type: transaction_elements.CONTRACT,
                data: contract,
            });
        } else {
            // If data belongs to existing contract in memory, update it.
            this.elements[current_account]?.splice(same_contract_index, 1, {
                type: transaction_elements.CONTRACT,
                data: contract,
            });
        }

        this.elements = { ...this.elements }; // force update
        // Archive a verified transaction snapshot independently of the drawer.
        // Never attach a record from a different active Deriv account.
        const client = this.core?.client;
        if (client?.loginid === current_account && typeof client.is_virtual === 'boolean') {
            try {
                // Some final messages are deltas. Keep purchase identity from
                // the drawer snapshot, but never borrow its earlier P/L/status.
                const previous = journalPurchaseSnapshot;
                recordBrowserJournalTrade({
                    ...data,
                    contract_type: data.contract_type ?? previous?.contract_type,
                    purchase_time: data.purchase_time ?? previous?.purchase_time,
                    date_start: data.date_start ?? previous?.date_start,
                    date_expiry: data.date_expiry ?? previous?.date_expiry,
                    currency: data.currency ?? previous?.currency,
                    underlying_symbol: data.underlying_symbol ?? previous?.underlying_symbol,
                }, current_account, client.is_virtual ? 'demo' : 'real', is_completed, contract.run_id);
            } catch { /* A journal storage issue must never affect trading. */ }
        }
    }

    clear() {
        if (this.elements && this.elements[this.core?.client?.loginid as string]?.length > 0) {
            this.elements[this.core?.client?.loginid as string] = [];
        }
        this.recovered_completed_transactions = this.recovered_completed_transactions?.slice(0, 0);
        this.recovered_transactions = this.recovered_transactions?.slice(0, 0);
        this.is_transaction_details_modal_open = false;
    }

    registerReactions() {
        const { client } = this.core;

        // Write transactions to session storage on each change in transaction elements.
        const disposeTransactionElementsListener = reaction(
            () => this.elements[client?.loginid as string],
            elements => {
                const stored_transactions = getStoredItemsByKey(this.TRANSACTION_CACHE, {});
                stored_transactions[client.loginid as string] = elements?.slice(0, 5000) ?? [];
                setStoredItemsByKey(this.TRANSACTION_CACHE, stored_transactions);
            }
        );

        // User could've left the page mid-contract. On initial load, try
        // to recover any pending contracts so we can reflect accurate stats
        // and transactions.
        const disposeRecoverContracts = reaction(
            () => this.transactions.length,
            () => this.recoverPendingContracts()
        );

        return () => {
            disposeTransactionElementsListener();
            disposeRecoverContracts();
        };
    }

    recoverPendingContracts(contract = null) {
        this.transactions.forEach(({ data: trx }) => {
            if (
                typeof trx === 'string' ||
                trx?.is_completed ||
                !trx?.contract_id ||
                this.recovered_transactions.includes(trx?.contract_id)
            )
                return;
            this.recoverPendingContractsById(trx.contract_id, contract);
        });
    }

    updateResultsCompletedContract(contract: ProposalOpenContract) {
        const { journal, summary_card } = this.root_store;
        const { contract_info } = summary_card;
        const { currency, profit } = contract;

        if (contract.contract_id !== contract_info?.contract_id) {
            this.onBotContractEvent(contract);

            if (contract.contract_id && !this.recovered_transactions.includes(contract.contract_id)) {
                this.recovered_transactions.push(contract.contract_id);
            }
            if (
                contract.contract_id &&
                !this.recovered_completed_transactions.includes(contract.contract_id) &&
                isEnded(contract)
            ) {
                this.recovered_completed_transactions.push(contract.contract_id);

                journal.onLogSuccess({
                    log_type: profit && profit > 0 ? LogTypes.PROFIT : LogTypes.LOST,
                    extra: { currency, profit },
                });
            }
        }
    }

    sortOutPositionsBeforeAction(positions: TPortfolioPosition[], element_id?: number) {
        positions?.forEach(position => {
            if (!element_id || (element_id && position.id === element_id)) {
                const contract_details = position.contract_info;
                this.updateResultsCompletedContract(contract_details);
            }
        });
    }

    async recoverPendingContractsById(contract_id: number, contract: ProposalOpenContract | null = null) {
        // TODO: need to fix as the portfolio is not available now
        // const positions = this.core.portfolio.positions;
        const positions: TPortfolioPosition[] = [];

        if (contract) {
            this.is_called_proposal_open_contract = true;
            if (contract.contract_id === contract_id) {
                this.updateResultsCompletedContract(contract);
            }
        }

        if (!this.is_called_proposal_open_contract) {
            if (this.core?.client?.loginid) {
                const current_account = this.core?.client?.loginid;
                if (!this.elements[current_account]?.length) {
                    this.sortOutPositionsBeforeAction(positions);
                }

                const elements = this.elements[current_account];
                const [element = null] = elements;
                if (typeof element?.data === 'object' && !element?.data?.profit) {
                    const element_id = element.data.contract_id;
                    this.sortOutPositionsBeforeAction(positions, element_id);
                }
            }
        }
    }
}

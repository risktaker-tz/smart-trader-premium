// Ported from protrades (official source) for correct contract handling and run panel updates
import { getRoundedNumber } from '@/components/shared';
import { api_base } from '../../api/api-base';
import { observer as globalObserver } from '../../../utils/observer';
import { contract as broadcastContract, contractStatus } from '../utils/broadcast';
import { openContractReceived, sell } from './state/actions';

export default Engine =>
    class OpenContract extends Engine {
        observeOpenContract() {
            if (!api_base.api) return;

            const subscription = api_base.api.onMessage().subscribe(({ data }) => {
                if (data.msg_type === 'proposal_open_contract') {
                    this.handleOpenContract(data.proposal_open_contract);
                }
            });
            api_base.pushSubscription(subscription);
        }

        ensureOpenContractStream() {
            if (this.openContractStreamId) {
                return Promise.resolve(true);
            }
            if (this.openContractStreamPromise) {
                return this.openContractStreamPromise;
            }
            if (!api_base.api || this.isRuntimeMonitorStopped?.()) {
                return Promise.resolve(false);
            }

            this.openContractStreamPromise = api_base.api
                .send({ proposal_open_contract: 1, subscribe: 1 })
                .then(response => {
                    if (this.isRuntimeMonitorStopped?.()) {
                        const staleSubscriptionId = response?.subscription?.id;
                        if (staleSubscriptionId) void api_base.api.forget?.(staleSubscriptionId);
                        return false;
                    }

                    this.openContractStreamId = response?.subscription?.id || '';
                    const contract = response?.proposal_open_contract;
                    if (contract?.contract_id) {
                        this.handleOpenContract(contract);
                    }
                    return Boolean(this.openContractStreamId);
                })
                .catch(() => false)
                .then(isActive => {
                    if (!isActive) this.openContractStreamPromise = null;
                    return isActive;
                });

            return this.openContractStreamPromise;
        }

        stopOpenContractStream() {
            const subscriptionId = this.openContractStreamId;
            this.openContractStreamId = '';
            this.openContractStreamPromise = null;
            if (subscriptionId && api_base.api?.forget) {
                void Promise.resolve(api_base.api.forget(subscriptionId)).catch(() => null);
            }
            // Silently-subscribed contract streams (late purchase responses,
            // detached leg tracking) must not keep streaming in the
            // background after the session releases its streams.
            const silentStreamIds = Array.from(this.silentOpenContractStreamIds || []);
            this.silentOpenContractStreamIds = new Set();
            silentStreamIds.forEach(id => {
                void Promise.resolve(api_base.api?.forget?.(id)).catch(() => null);
            });
        }

        hasUnsettledRuntimeContracts() {
            const hedgeHasOpenLegs = Boolean(
                this.activeHedgePair?.contractIds?.some(
                    contractId => !this.activeHedgePair?.soldContracts?.[String(contractId)]
                )
            );

            return Boolean(
                this.contractId ||
                    this.bulkContractIds?.length ||
                    hedgeHasOpenLegs ||
                    this.defaultBotStrategyActiveContracts?.size
            );
        }

        stopOpenContractStreamWhenIdle() {
            if (this.hasUnsettledRuntimeContracts()) return false;
            this.stopOpenContractStream();
            return true;
        }

        handleOpenContract(contract) {
            if (!contract) {
                return;
            }

            const contractId = String(contract.contract_id || '');
            if (contractId && this.detachedRuntimeContractIds?.has(contractId)) {
                const isSold = Boolean(
                    contract.is_sold ||
                        contract.status === 'sold' ||
                        (contract.is_expired && contract.sell_price !== undefined)
                );
                broadcastContract({ accountID: api_base.account_info?.loginid, ...contract });
                if (isSold) {
                    contractStatus({
                        id: 'contract.sold',
                        data: contract.transaction_ids?.sell,
                        contract,
                    });
                    globalObserver.emit('balance.refresh', {
                        source: 'detached_runtime_contract_sold',
                        contract_id: contract.contract_id,
                    });
                    this.detachedRuntimeContractIds.delete(contractId);
                }
                return;
            }

            if (!this.expectedContractId(contract.contract_id)) return;

            // With single source of truth, contract MUST be for active account.
            this.setContractFlags(contract);

            this.data.contract = contract;
            this.recordAccumulatorContract?.(contract);
            this.updateCandleOpenTradeCountdown?.(contract);

            broadcastContract({ accountID: api_base.account_info.loginid, ...contract });

            if (this.isSold) {
                let is_hedge_contract = false;

                if (
                    this.activeHedgePair?.contractIds?.some(
                        contract_id => String(contract_id) === String(contract.contract_id)
                    )
                ) {
                    is_hedge_contract = true;
                    const has_processed_hedge_contract = this.activeHedgePair.soldContracts?.[contract.contract_id];

                    if (has_processed_hedge_contract) {
                        this.store.dispatch(openContractReceived());
                        return;
                    }

                    this.activeHedgePair.soldContracts[contract.contract_id] = contract;
                    clearTimeout(this.transaction_recovery_timeout);
                    this.updateTotals(contract, { skipManagedMoneyManagement: true });
                    contractStatus({
                        id: 'contract.sold',
                        data: contract.transaction_ids.sell,
                        contract,
                    });
                    globalObserver.emit('balance.refresh', {
                        source: 'hedge_contract_sold',
                        contract_id: contract.contract_id,
                    });

                    const sold_count = Object.keys(this.activeHedgePair.soldContracts).length;
                    const is_hedge_complete = sold_count >= this.activeHedgePair.contractIds.length;

                    if (!is_hedge_complete) {
                        this.store.dispatch(openContractReceived());
                        return;
                    }

                    const contracts = Object.values(this.activeHedgePair.soldContracts);
                    const legResults = Object.entries(this.activeHedgePair.legs || {}).reduce(
                        (accumulator, [key, leg]) => ({
                            ...accumulator,
                            [key]: {
                                ...leg,
                                profit: 0,
                                result: '',
                            },
                        }),
                        {}
                    );

                    contracts.forEach(item => {
                        const legKey = this.activeHedgePair.legsByContractId?.[item.contract_id];

                        if (!legKey || !legResults[legKey]) {
                            return;
                        }

                        const legProfit = Number(item.sell_price || 0) - Number(item.buy_price || 0);
                        const roundedLegProfit = getRoundedNumber(legProfit, item.currency || contract.currency);
                        const numericLegProfit = Number(roundedLegProfit);

                        legResults[legKey] = {
                            ...legResults[legKey],
                            contractId: item.contract_id,
                            profit: roundedLegProfit,
                            result: numericLegProfit > 0 ? 'win' : numericLegProfit < 0 ? 'loss' : 'break_even',
                        };
                    });

                    const combined_profit = contracts.reduce(
                        (total, item) => total + Number(item.sell_price || 0) - Number(item.buy_price || 0),
                        0
                    );
                    const rounded_profit = getRoundedNumber(combined_profit, contract.currency);
                    const numeric_profit = Number(rounded_profit);
                    const hedge_result = numeric_profit > 0 ? 'win' : numeric_profit < 0 ? 'loss' : 'break_even';

                    this.lastHedgeResult = {
                        completed: true,
                        partial: false,
                        result: hedge_result,
                        profit: rounded_profit,
                        currency: contract.currency,
                        contractIds: [...this.activeHedgePair.contractIds],
                        contracts,
                        legs: legResults,
                    };

                    this.setHedgePairEvent({
                        status: `completed_${hedge_result}`,
                        title: `Hedge pair completed: ${hedge_result.replace('_', '-')}`,
                        details: `Combined profit/loss ${rounded_profit} ${contract.currency}.`,
                    });

                    if (this.independentPositionRecovery?.enabled) {
                        this.updateIndependentPositionRecovery?.(this.lastHedgeResult);
                    } else {
                        this.updateConfiguredHedgeLegRecovery?.(this.lastHedgeResult);
                    }
                    this.applyManagedMoneyManagementResult?.(rounded_profit, {
                        symbol:
                            this.activeHedgePair.symbol ||
                            contracts[0]?.underlying ||
                            this.tradeOptions?.symbol ||
                            this.symbol,
                        hedge: true,
                    });
                    this.clearCandleOpenTradeCountdown?.();

                    this.activeHedgePair = null;
                    this.bulkContractIds = [];
                }

                this.contractId = '';
                clearTimeout(this.transaction_recovery_timeout);

                if (!is_hedge_contract) {
                    if (Array.isArray(this.bulkContractIds)) {
                        this.bulkContractIds = this.bulkContractIds.filter(
                            contract_id => String(contract_id) !== String(contract.contract_id)
                        );
                    }
                    this.updateTotals(contract);
                    contractStatus({
                        id: 'contract.sold',
                        data: contract.transaction_ids.sell,
                        contract,
                    });
                    globalObserver.emit('balance.refresh', {
                        source: 'contract_sold',
                        contract_id: contract.contract_id,
                    });
                    this.clearCandleOpenTradeCountdown?.();
                }

                if (this.afterPromise) {
                    const afterPromise = this.afterPromise;
                    this.afterPromise = null;
                    afterPromise();
                }

                this.store.dispatch(sell());
                if (this.isRuntimeMonitorStopped?.()) {
                    this.stopOpenContractStreamWhenIdle();
                }
            } else {
                this.store.dispatch(openContractReceived());
            }
        }

        scheduleHedgePairSettlementRecovery(delayMs = 10000) {
            clearTimeout(this.hedge_pair_settlement_recovery_timeout);
            this.hedge_pair_settlement_recovery_timeout = setTimeout(
                () => {
                    this.recoverActiveHedgePairSettlement?.();
                },
                Math.max(1000, Number(delayMs) || 10000)
            );
        }

        async recoverActiveHedgePairSettlement() {
            if (!api_base.api || !this.activeHedgePair?.contractIds?.length) {
                return;
            }

            const now = Date.now();
            this.activeHedgePair.recoveryStartedAt = this.activeHedgePair.recoveryStartedAt || now;
            this.activeHedgePair.recoveryAttempts = Number(this.activeHedgePair.recoveryAttempts || 0) + 1;

            const missing_contract_ids = this.activeHedgePair.contractIds.filter(
                contract_id => !this.activeHedgePair.soldContracts?.[String(contract_id)]
            );

            if (!missing_contract_ids.length) {
                return;
            }

            await Promise.all(
                missing_contract_ids.map(contract_id =>
                    api_base.api
                        .send({ proposal_open_contract: 1, contract_id })
                        .then(response => {
                            const contract = response?.proposal_open_contract;
                            if (contract?.contract_id) {
                                this.handleOpenContract(contract);
                            }
                        })
                        .catch(() => null)
                )
            );

            if (!this.activeHedgePair?.contractIds?.length) {
                return;
            }

            const still_missing_contract_ids = this.activeHedgePair.contractIds.filter(
                contract_id => !this.activeHedgePair.soldContracts?.[String(contract_id)]
            );
            const recovery_age_ms = Date.now() - Number(this.activeHedgePair.recoveryStartedAt || Date.now());
            const should_continue_recovery =
                still_missing_contract_ids.length > 0 &&
                recovery_age_ms < 2 * 60 * 1000 &&
                Number(this.activeHedgePair.recoveryAttempts || 0) < 30;

            // A stopped session must never re-arm the recovery loop; the
            // runtime monitor gate is what keeps this worker from surviving a
            // stop that lands mid-recovery.
            if (should_continue_recovery && !this.isRuntimeMonitorStopped?.()) {
                this.scheduleHedgePairSettlementRecovery?.(4000);
            }
        }

        waitForAfter() {
            return new Promise(resolve => {
                this.afterPromise = resolve;
            });
        }

        setContractFlags(contract) {
            const { is_expired, is_valid_to_sell, is_sold, entry_tick, sell_price, status } = contract;

            this.isSold = Boolean(is_sold || status === 'sold' || (is_expired && sell_price !== undefined));
            this.isSellAvailable = !this.isSold && Boolean(is_valid_to_sell);
            this.isExpired = Boolean(is_expired);
            this.hasEntryTick = Boolean(entry_tick);
        }

        expectedContractId(contractId) {
            const normalized_contract_id = String(contractId);

            return (
                (this.contractId && normalized_contract_id === String(this.contractId)) ||
                (Array.isArray(this.bulkContractIds) &&
                    this.bulkContractIds.length > 0 &&
                    this.bulkContractIds.some(item => String(item) === normalized_contract_id))
            );
        }

        getSellPrice() {
            const { bid_price: bidPrice, buy_price: buyPrice, currency } = this.data.contract;
            return getRoundedNumber(Number(bidPrice) - Number(buyPrice), currency);
        }
    };

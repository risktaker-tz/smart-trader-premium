import { localize } from '@deriv-com/translations';
import { api_base } from '../../api/api-base';
import { doUntilDone, tradeOptionToProposal } from '../utils/helpers';
import { clearProposals, proposalsReady } from './state/actions';

export default Engine =>
    class Proposal extends Engine {
        makeProposals(trade_option) {
            if (!this.isNewTradeOption(trade_option)) {
                return;
            }

            // Generate a purchase reference when trade options are different from previous trade options.
            // This will ensure the bot doesn't mistakenly purchase the wrong proposal.
            this.regeneratePurchaseReference();
            this.trade_option = trade_option;
            this.proposal_templates = tradeOptionToProposal(trade_option, this.getPurchaseReference());
            this.renewProposalsOnPurchase();
        }

        isFastTickExecutionEnabled() {
            return Boolean(this.options?.fastTickExecutionEnabled);
        }

        selectProposal(contract_type) {
            const { proposals } = this.data;

            if (proposals.length === 0) {
                throw Error(localize('Proposals are not ready'));
            }

            const to_buy = proposals.find(proposal => {
                if (
                    proposal.contract_type === contract_type &&
                    proposal.purchase_reference === this.getPurchaseReference()
                ) {
                    // Below happens when a user has had one of the proposals return
                    // with a ContractBuyValidationError. We allow the logic to continue
                    // to here cause the opposite proposal may still be valid. Only once
                    // they attempt to purchase the errored proposal we will intervene.
                    if (proposal.error) {
                        throw proposal.error;
                    }

                    return proposal;
                }

                return false;
            });

            if (!to_buy) {
                throw new Error(localize('Selected proposal does not exist'));
            }

            return {
                id: to_buy.id,
                askPrice: to_buy.ask_price,
            };
        }

        renewProposalsOnPurchase() {
            if (this.isFastTickExecutionEnabled() && this.has_hot_proposal_subscriptions) {
                // In fast-tick mode with hot subscriptions, proposals auto-update
                // via the subscription stream after each purchase (buyWithFastContractStream
                // sends subscribe:1). Do NOT clear proposals or proposalsReady — that
                // would create a gap where watch('before') hangs waiting for proposals
                // that are already being streamed. Do NOT forget_all — it races with
                // the active subscription and can kill it. Just re-request to ensure
                // subscriptions stay alive.
                this.requestProposals();
                return;
            }

            this.data.proposals = [];
            this.store.dispatch(clearProposals());
            this.requestProposals();
        }

        renewProposalsAfterPurchase() {
            if (this.isFastTickExecutionEnabled()) {
                // Fast-tick hot subscriptions keep proposals fresh automatically.
                // Calling renewProposalsOnPurchase here would create a race with
                // prepareFastTickNextPurchase which is already setting up the next cycle.
                return;
            }
            this.renewProposalsOnPurchase();
        }

        requestProposals() {
            // Since there are two proposals (in most cases), an error may be logged twice, to avoid this
            // flip this boolean on error.
            let has_informed_error = false;

            Promise.all(
                this.proposal_templates.map(proposal => {
                    if (proposal.subscribe) {
                        this.has_hot_proposal_subscriptions = true;
                    }
                    doUntilDone(() => {
                        return api_base.api.send(proposal);
                    }).catch(error => {
                        // We intercept ContractBuyValidationError as user may have specified
                        // e.g. a DIGITUNDER 0 or DIGITOVER 9, while one proposal may be invalid
                        // the other is valid. We will error on Purchase rather than here.

                        if (error?.error?.code === 'ContractBuyValidationError') {
                            this.data.proposals.push({
                                ...error.error.echo_req,
                                ...error.echo_req.passthrough,
                                error,
                            });

                            return null;
                        }
                        if (!has_informed_error) {
                            has_informed_error = true;
                            this.$scope.observer.emit('Error', error.error);
                        }
                        return null;
                    });
                })
            );
        }

        observeProposals() {
            if (!api_base.api) return;
            const subscription = api_base.api.onMessage().subscribe(response => {
                if (response.data.msg_type === 'proposal') {
                    const { passthrough, proposal } = response.data;
                    if (proposal && passthrough?.purchase_reference && this.isFastTickExecutionEnabled()) {
                        const existing_index = this.data.proposals.findIndex(
                            p =>
                                p.purchase_reference === passthrough.purchase_reference &&
                                p.contract_type === passthrough.contract_type
                        );
                        const hot_proposal = { ...proposal, ...passthrough, updated_at: Date.now() };

                        if (existing_index === -1) {
                            this.data.proposals.push(hot_proposal);
                        } else {
                            this.data.proposals[existing_index] = hot_proposal;
                        }
                        this.checkProposalReady();
                    } else if (proposal && this.data.proposals.findIndex(p => p.id === proposal.id) === -1) {
                        this.data.proposals.push({ ...proposal, ...passthrough });
                        this.checkProposalReady();
                    }
                }
            });
            api_base.pushSubscription(subscription);
        }

        checkProposalReady() {
            // Proposals are considered ready when the proposals in our memory match the ones
            // we've requested from the API, we determine this by checking the passthrough of the response.
            const { proposals } = this.data;

            if (proposals.length > 0 && this.proposal_templates) {
                const has_equal_proposals = this.proposal_templates.every(template => {
                    return (
                        proposals.findIndex(proposal => {
                            return (
                                proposal.purchase_reference === template.passthrough.purchase_reference &&
                                proposal.contract_type === template.contract_type
                            );
                        }) !== -1
                    );
                });

                if (has_equal_proposals) {
                    this.startPromise.then(() => this.store.dispatch(proposalsReady()));
                }
            }
        }

        isNewTradeOption(trade_option) {
            if (!this.trade_option) {
                this.trade_option = trade_option;
                return true;
            }

            // Compare incoming "trade_option" argument with "this.trade_option", if any
            // of the values is different, this is a new tradeOption and new proposals
            // should be generated.
            return [
                'amount',
                'barrierOffset',
                'basis',
                'duration',
                'duration_unit',
                'prediction',
                'secondBarrierOffset',
                'symbol',
                'contractTypes',
                'underlying_symbol',
            ].some(value => this.trade_option[value] !== trade_option[value]);
        }
    };
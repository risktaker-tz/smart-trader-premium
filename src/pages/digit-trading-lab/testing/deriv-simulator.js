/**
 * Deriv WebSocket protocol simulator (V3 wire contract — the exact shapes
 * the app's settlement stack consumes over the shared connection).
 *
 * It models the broker faithfully enough to run the REAL app code live:
 *   • authorize / ping / proposal / buy (proposal-id form)
 *   • proposal_open_contract: snapshot + subscribe stream + one-off polls,
 *     duplicate subscribe → AlreadySubscribed (real broker behavior)
 *   • tick engine: every open contract advances per tick, pushes live
 *     updates to its subscribers, settles at tick_count == duration with
 *     is_sold/is_expired/status/profit/exit_tick/sell_price
 *   • balances: stakes deducted on buy, payouts credited on settle
 *   • scenario knobs (straddled buy_time across a second boundary,
 *     stalled push after the snapshot, one-off poll errors, socket drops)
 *
 * Contract state survives socket drops — exactly like the real broker:
 * a reconnected client that re-subscribes (or polls) finds its contracts.
 */

// The simulator requires Node built-ins (ws server, path) directly — jest
// resolves bare 'ws' to the browser stub.
/* eslint-disable @typescript-eslint/no-require-imports */
class DerivSimulator {
    constructor({ logger = (_line) => undefined } = {}) {
        this.wss = null;
        this.port = 0;
        this.log = logger;
        this.resetScenario();
        this.clearState();
    }

    resetScenario({
        straddleBuyCount = 0, // first N buys land in alternating seconds
        duplicateSubscribeErrors = true,
        oneOffPollsError = false,
        stallPushAfterSnapshot = false,
        stallPushAcrossReconnects = false, // stall survives new sockets (per-contract)
        dropSocketsAfterMs = null,
        payoutMultiplier = 1.95,
        tickMs = 250,
    } = {}) {
        this.scenario = {
            straddleBuyCount,
            duplicateSubscribeErrors,
            oneOffPollsError,
            stallPushAfterSnapshot,
            stallPushAcrossReconnects,
            dropSocketsAfterMs,
            payoutMultiplier,
            tickMs,
        };
        this.buyCounter = 0;
        this.stalledContractIds = new Set();
        // (Re-)arm the socket-drop timer for this scenario.
        if (this.dropTimer) {
            clearTimeout(this.dropTimer);
            this.dropTimer = null;
        }
        // Arm a mid-contract drop only once a contract has actually been
        // purchased. Starting here allowed slow test setup to consume the
        // entire delay before any socket/contract existed.
    }

    clearState() {
        this.nextContractId = 500001;
        this.nextProposalId = 1;
        this.nextTxnId = 91000000001;
        this.nextSubId = 1;
        this.balance = 10000;
        this.currency = 'USD';
        this.proposals = new Map();
        this.contracts = new Map();
        this.clients = new Set();
        this.outcomeScript = null; // (legKey, contract) => 'win' | 'lose'
        this.tickTimer = null;
        this.dropTimer = null;
    }

    start() {
        // jest + jsdom resolves bare 'ws' to the browser stub (browser.js),
        // so load the real CJS entry by absolute file path (the exports map
        // only gates package-specifier resolution, not direct file paths).
        const wsIndex = require('path').join(
            require('path').dirname(require.resolve('ws/package.json')),
            'index.js'
        );
        const { WebSocketServer } = require(wsIndex);
        this.wss = new WebSocketServer({ port: 0 });
        this.port = this.wss.address().port;
        this.wss.on('connection', socket => this.onConnection(socket));
        this.tickTimer = setInterval(() => this.advanceTicks(), this.scenario.tickMs);
        // Per-scenario drop timers are armed by resetScenario().
        return this.port;
    }

    async stop() {
        if (this.tickTimer) clearInterval(this.tickTimer);
        if (this.dropTimer) clearTimeout(this.dropTimer);
        this.tickTimer = null;
        this.dropTimer = null;
        for (const client of [...this.clients]) {
            try { client.close(); } catch { /* ignore */ }
        }
        this.clients.clear();
        if (this.wss) {
            await new Promise(resolve => this.wss.close(resolve));
            this.wss = null;
        }
    }

    getUrl() {
        return `ws://127.0.0.1:${this.port}/trading/v1/options/ws/public`;
    }

    onConnection(socket) {
        this.clients.add(socket);
        socket.subscriptions = new Map(); // contract_id -> subscription info

        socket.on('close', () => {
            this.clients.delete(socket);
            // Real broker keeps contract state; per-socket subscriptions die.
        });
        socket.on('error', () => {
            this.clients.delete(socket);
        });
        socket.on('message', raw => {
            let request;
            try { request = JSON.parse(raw.toString()); } catch { return; }
            this.handleRequest(socket, request);
        });
    }

    send(socket, payload) {
        if (socket.readyState !== 1) return;
        try { socket.send(JSON.stringify(payload)); } catch { /* client vanished */ }
    }

    handleRequest(socket, request) {
        const req_id = request.req_id;
        const echo = { ...request };
        delete echo.req_id;

        if (request.authorize !== undefined) {
            this.send(socket, {
                authorize: {
                    loginid: 'VRTC1',
                    balance: this.balance.toFixed(2),
                    currency: this.currency,
                    is_virtual: 1,
                    account_list: [{ loginid: 'VRTC1', currency: this.currency, is_virtual: 1 }],
                },
                msg_type: 'authorize',
                echo_req: echo,
                req_id,
            });
            return;
        }

        if (request.ping !== undefined) {
            this.send(socket, { ping: 'pong', msg_type: 'ping', echo_req: echo, req_id });
            return;
        }

        if (request.proposal !== undefined) {
            const id = `sim-proposal-${this.nextProposalId++}`;
            const stake = parseFloat(request.amount) || 1;
            this.proposals.set(id, { ...request });
            this.send(socket, {
                proposal: {
                    id,
                    ask_price: stake.toFixed(2),
                    display_value: stake.toFixed(2),
                    payout: (stake * this.scenario.payoutMultiplier).toFixed(2),
                    spot: '1023.45',
                    contract_type: request.contract_type,
                    longcode: `Simulated ${request.contract_type} contract`,
                },
                msg_type: 'proposal',
                echo_req: echo,
                req_id,
            });
            return;
        }

        if (request.buy !== undefined && request.buy !== '1') {
            this.handleBuy(socket, request, echo, req_id);
            return;
        }

        if (request.proposal_open_contract !== undefined) {
            this.handleOpenContract(socket, request, echo, req_id);
            return;
        }

        if (request.forget !== undefined || request.forget_all !== undefined) {
            this.send(socket, { forget_all: request.forget_all, msg_type: 'forget', echo_req: echo, req_id });
            return;
        }

        if (request.balance !== undefined) {
            this.send(socket, {
                balance: { balance: this.balance.toFixed(2), currency: this.currency },
                msg_type: 'balance',
                echo_req: echo,
                req_id,
            });
            return;
        }

        this.send(socket, {
            error: { code: 'UnrecognizedRequest', message: 'Simulator does not implement this call.' },
            msg_type: Object.keys(request)[0] || 'unknown',
            echo_req: echo,
            req_id,
        });
    }

    handleBuy(socket, request, echo, req_id) {
        const proposal = this.proposals.get(String(request.buy));
        const stake = proposal ? parseFloat(proposal.amount) || 1 : parseFloat(request.price) || 1;
        const contract_type = proposal?.contract_type || 'CALL';
        const duration = proposal?.duration || 3;
        const duration_unit = proposal?.duration_unit || 't';
        const symbol = proposal?.symbol || proposal?.underlying_symbol || 'R_100';

        // buy_time is an epoch SECOND on the real broker. The straddle
        // scenario forces consecutive buys into consecutive seconds — the
        // way real buys straddle a second boundary under load.
        const now_seconds = Math.floor(Date.now() / 1000);
        this.buyCounter += 1;
        const straddles = this.scenario.straddleBuyCount === Infinity
            || this.buyCounter <= this.scenario.straddleBuyCount;
        const buy_time = straddles
            ? now_seconds + ((this.buyCounter - 1) % 2)
            : now_seconds;

        const contract_id = String(this.nextContractId++);
        const payout = +(stake * this.scenario.payoutMultiplier).toFixed(2);
        const transaction_id = String(this.nextTxnId++);

        const contract = {
            contract_id,
            transaction_ids: { buy: transaction_id },
            contract_type,
            status: 'open',
            is_sold: 0,
            is_expired: 0,
            is_valid_to_sell: 1,
            buy_price: stake.toFixed(2),
            payout: payout.toFixed(2),
            sell_price: null,
            bid_price: stake.toFixed(2),
            profit: '0.00',
            currency: this.currency,
            underlying: symbol,
            symbol,
            date_start: buy_time,
            date_expiry: buy_time + duration,
            entry_tick: '1023.45',
            entry_tick_time: buy_time,
            exit_tick: null,
            exit_tick_time: null,
            current_spot: '1023.45',
            tick_count: 0,
            tick_stream: ['1023.45'],
            duration,
            duration_unit,
            stake,
            payoutValue: payout,
            legKey: request.__simLegKey || contract_type,
            buy_time,
        };
        this.balance = +(this.balance - stake).toFixed(2);
        this.contracts.set(contract_id, contract);
        this.proposals.delete(String(request.buy));

        if (this.buyCounter === 1 && this.scenario.dropSocketsAfterMs !== null) {
            this.dropTimer = setTimeout(() => {
                this.log(`[sim] scenario: dropping ${this.clients.size} client socket(s) mid-contract`);
                for (const client of [...this.clients]) {
                    try { client.close(4000, 'simulated connection drop'); } catch { /* ignore */ }
                }
            }, this.scenario.dropSocketsAfterMs);
        }

        this.send(socket, {
            buy: {
                contract_id,
                transaction_id,
                transaction_ids: { buy: transaction_id },
                buy_price: stake.toFixed(2),
                payout: payout.toFixed(2),
                balance_after: this.balance.toFixed(2),
                buy_time,
                start_time: buy_time,
                longcode: `Simulated ${contract_type} contract`,
                contract_type,
                currency: this.currency,
            },
            msg_type: 'buy',
            echo_req: echo,
            req_id,
        });
        this.log(`[sim] buy accepted: ${contract_type} #${contract_id} stake=${stake} buy_time=${buy_time}`);
    }

    handleOpenContract(socket, request, echo, req_id) {
        // Match the real Deriv request schema. Silently accepting a string
        // here hid the production hedge-settlement failure from every test.
        if (!Number.isSafeInteger(request.contract_id) || request.contract_id <= 0) {
            this.send(socket, {
                error: { code: 'InputValidationFailed', message: 'contract_id must be an integer.' },
                msg_type: 'proposal_open_contract',
                echo_req: echo,
                req_id,
            });
            return;
        }
        const contract = this.contracts.get(String(request.contract_id));
        if (!contract) {
            this.send(socket, {
                error: { code: 'ContractNotFound', message: 'Contract not found.' },
                msg_type: 'proposal_open_contract',
                echo_req: echo,
                req_id,
            });
            return;
        }

        const wants_subscribe = request.subscribe === 1;

        if (wants_subscribe) {
            const existing = socket.subscriptions.get(String(request.contract_id));
            if (existing && this.scenario.duplicateSubscribeErrors) {
                this.send(socket, {
                    error: {
                        code: 'AlreadySubscribed',
                        message: 'You are already subscribed to proposal_open_contract.',
                    },
                    msg_type: 'proposal_open_contract',
                    echo_req: echo,
                    req_id,
                });
                return;
            }
            const sub_id = `poc-${this.nextSubId++}`;
            socket.subscriptions.set(String(request.contract_id), { id: sub_id, stalled: false });
            const snapshot = this.publicContract(contract);
            this.send(socket, {
                proposal_open_contract: snapshot,
                subscription: { id: sub_id },
                msg_type: 'proposal_open_contract',
                echo_req: echo,
                req_id,
            });
            if (this.scenario.stallPushAfterSnapshot) {
                if (this.scenario.stallPushAcrossReconnects) {
                    this.stalledContractIds.add(String(request.contract_id));
                } else {
                    socket.subscriptions.get(String(request.contract_id)).stalled = true;
                }
            }
            return;
        }

        // One-off poll (no subscribe).
        if (this.scenario.oneOffPollsError) {
            // 'already_subscribed' — the broker reports the contract already
            // has a live push subscription (a HEALTHY transport signal).
            // true — a genuine transport-level failure (rate limited).
            this.send(socket, this.scenario.oneOffPollsError === 'already_subscribed'
                ? {
                    error: {
                        code: 'AlreadySubscribed',
                        message: 'You are already subscribed to proposal_open_contract.',
                    },
                    msg_type: 'proposal_open_contract',
                    echo_req: echo,
                    req_id,
                }
                : {
                    error: {
                        code: 'RateLimit',
                        message: 'Too many requests.',
                    },
                    msg_type: 'proposal_open_contract',
                    echo_req: echo,
                    req_id,
                });
            return;
        }
        this.send(socket, {
            proposal_open_contract: this.publicContract(contract),
            msg_type: 'proposal_open_contract',
            echo_req: echo,
            req_id,
        });
    }

    publicContract(contract) {
        const {
            stake: _stake,
            payoutValue: _payoutValue,
            legKey: _legKey,
            duration: _duration,
            duration_unit: _duration_unit,
            ...public_fields
        } = contract;
        return { ...public_fields };
    }

    advanceTicks() {
        for (const contract of this.contracts.values()) {
            if (contract.is_sold) continue;
            contract.tick_count += 1;
            // Deterministic walk: 1023.45 + tick index * 1.10 (always rising).
            const spot = +(1023.45 + contract.tick_count * 1.1).toFixed(2);
            contract.current_spot = String(spot);
            contract.tick_stream.push(String(spot));

            const outcome = this.outcomeScript
                ? this.outcomeScript(contract.legKey, contract)
                : (contract.contract_type === 'CALL' || contract.contract_type === 'DIGITEVEN' ? 'win' : 'lose');
            const last_tick = contract.tick_count >= contract.duration;

            if (!last_tick) {
                // Interim bid: winners approach payout, losers drift to zero.
                const progress = contract.tick_count / contract.duration;
                const interim = outcome === 'win'
                    ? contract.stake + (contract.payoutValue - contract.stake) * progress
                    : contract.stake * (1 - progress);
                contract.bid_price = interim.toFixed(2);
                contract.profit = (interim - contract.stake).toFixed(2);
            } else {
                // Settle.
                const won = outcome === 'win';
                contract.status = won ? 'won' : 'lost';
                contract.is_sold = 1;
                contract.is_expired = 1;
                contract.is_valid_to_sell = 0;
                contract.exit_tick = String(spot);
                contract.exit_tick_time = contract.buy_time + contract.tick_count;
                contract.sell_price = won ? contract.payoutValue.toFixed(2) : '0.00';
                contract.bid_price = contract.sell_price;
                contract.profit = won ? (contract.payoutValue - contract.stake).toFixed(2) : (-contract.stake).toFixed(2);
                if (won) this.balance = +(this.balance + contract.payoutValue).toFixed(2);
                this.log(`[sim] settled: ${contract.contract_type} #${contract.contract_id} → ${contract.status} profit=${contract.profit}`);
            }

            this.pushContractUpdate(contract);
        }
    }

    pushContractUpdate(contract) {
        for (const socket of [...this.clients]) {
            const sub = socket.subscriptions?.get(String(contract.contract_id));
            if (!sub || sub.stalled) continue;
            if (this.stalledContractIds.has(String(contract.contract_id))) continue;
            this.send(socket, {
                proposal_open_contract: this.publicContract(contract),
                subscription: { id: sub.id },
                msg_type: 'proposal_open_contract',
                echo_req: { proposal_open_contract: 1, contract_id: contract.contract_id, subscribe: 1 },
            });
        }
    }
}

module.exports = { DerivSimulator };

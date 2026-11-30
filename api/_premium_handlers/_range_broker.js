/**
 * Range Trader — Deriv broker adapter implementing the engine's Broker
 * interface on top of the proven OTP → short-lived authenticated WebSocket
 * pattern (api/_premium_handlers/_deriv.js). Sockets are opened per operation
 * batch and closed after — never held open to idle (Cloudflare DO quota safe).
 * Every response records broker-accepted timestamps; nothing is assumed.
 */
const deriv = require('./_deriv');
const { normalizeContractFamilies } = require('../../src/lib/range-trader/contract-catalog');

const toMs = (seconds) => (seconds == null ? null : Number(seconds) * 1000);
async function readActiveSymbols(socket) {
    const response = await deriv.sendDeriv(socket, { active_symbols: 'brief' });
    const symbols = response.active_symbols || [];
    return symbols.map((s) => ({
        symbol: s.underlying_symbol,
        display_name: s.underlying_symbol_name,
        market: s.market,
        submarket: s.submarket,
        exchange_is_open: s.exchange_is_open,
        is_trading_suspended: s.is_trading_suspended,
    }));
}

async function readContractFamilies(socket, symbol) {
    const response = await deriv.sendDeriv(socket, { contracts_for: symbol });
    const available = (response.contracts_for && response.contracts_for.available) || [];
    return normalizeContractFamilies(available);
}

class DerivBroker {
    /** creds: { token, loginid } — decrypted server-side, never logged. */
    constructor(creds) {
        this.creds = creds;
    }

    async run(task) {
        this.batched = true;
        try {
            return await task();
        } finally {
            this.batched = false;
            const socket = await this.socketPromise?.catch(() => null);
            this.socketPromise = undefined;
            this.openSocket = undefined;
            try { socket?.close(); } catch { /* Already closed. */ }
        }
    }

    getSocketPromise() {
        if (!this.batched) return undefined;
        return this.socketPromise ??= deriv.connectAuthenticatedSocket(this.creds).then(socket => {
            this.openSocket = socket;
            return socket;
        });
    }

    async prepareConnection() {
        if (!this.batched) throw new Error('Connection preparation requires a broker batch.');
        return this.getSocketPromise();
    }

    clearFailedConnection() {
        if (!this.openSocket) this.socketPromise = undefined;
    }

    clearClosedConnection() {
        if (this.openSocket && this.openSocket.readyState !== 1) {
            this.openSocket = undefined;
            this.socketPromise = undefined;
        }
    }

    withSocket(callback) {
        return deriv.withSocket(this.creds, callback, this.getSocketPromise());
    }

    async identity() {
        // The OTP already binds the socket to the requested account.
        return this.withSocket(async (socket) => {
            const response = await deriv.sendDeriv(socket, { balance: 1 });
            const account = response.balance;
            if (account?.loginid && account.loginid !== this.creds.loginid) {
                throw Object.assign(new Error('Deriv returned a different trading account from the selected one.'), {
                    statusCode: 401,
                    brokerStage: 'account_binding',
                });
            }
            if (account?.balance == null || !Number.isFinite(Number(account.balance))) {
                throw new Error('Deriv did not return the account balance');
            }
            return {
                loginid: this.creds.loginid,
                is_virtual: this.creds.is_virtual === true,
                currency: account.currency || this.creds.currency,
                balance: Number(account.balance),
            };
        });
    }

    async serverTimeMs() {
        return this.withSocket(async (socket) => {
            const response = await deriv.sendDeriv(socket, { time: 1 });
            const epochMs = toMs(response.time) ?? Date.now();
            return { epochMs, measuredOffsetMs: epochMs - Date.now() };
        });
    }

    async listActiveSymbols() {
        return this.withSocket(readActiveSymbols);
    }

    async getContractsFor(symbol) {
        return this.withSocket(socket => readContractFamilies(socket, symbol));
    }

    async getCatalog(symbol) {
        return this.withSocket(async (socket) => {
            const symbols = await readActiveSymbols(socket);
            const families = await readContractFamilies(socket, symbol);
            return { symbols, families };
        });
    }

    async propose(req) {
        const p = await deriv.getProposal(this.creds, {
            amount: req.amount,
            basis: req.basis,
            contract_type: req.contract_type,
            currency: req.currency,
            duration: req.duration,
            duration_unit: req.duration_unit,
            symbol: req.symbol,
            barrier: req.barrier,
        }, this.getSocketPromise());
        return { id: p.id, ask_price: p.ask_price, payout: p.payout, expiryMs: p.expiry_time, longcode: p.longcode || '' };
    }

    async buy(proposalId, maxPrice) {
        try {
            const b = await deriv.buyContract(this.creds, { proposal_id: proposalId, max_price: maxPrice }, this.getSocketPromise());
            return {
                contract_id: b.contract_id,
                buy_price: b.buy_price,
                purchase_timeMs: b.purchase_time,
                expiryMs: null, // broker confirms expiry via proposal_open_contract
                longcode: b.longcode || '',
                start_timeMs: b.start_time,
            };
        } catch (e) {
            // Transport-level failure: outcome unknown, never blindly retried.
            if (e?.derivCode && !e.timeout) {
                throw Object.assign(e, { brokerRejected: true });
            }
            if ((e && e.timeout) || (e && /timed out|connection/i.test(String(e.message)))) {
                return { outcome: 'unknown' };
            }
            throw e;
        }
    }

    async openContract(contractId) {
        const c = await deriv.getContractStatus(this.creds, contractId, this.getSocketPromise());
        const settled = c.is_settled;
        const terminal = ['sold', 'won', 'lost', 'cancelled'].includes(c.status);
        if (settled && !terminal) throw new Error('Deriv settlement status needs reconciliation');
        const status = terminal ? c.status : 'open';
        return {
            contract_id: c.contract_id,
            status,
            is_expired: c.is_expired === true,
            is_valid_to_sell: c.is_valid_to_sell === true && !settled,
            profit: c.profit,
            stake: c.stake ?? 0,
            payout: c.payout,
            purchase_timeMs: c.purchase_time,
            expiry_timeMs: c.expiry_time,
            sell_price: c.sell_price,
            observedTerminalMs: settled ? Date.now() : null,
            currency: c.currency || 'USD',
            symbol: c.underlying || c.symbol || '',
            contract_type: c.contract_type || '',
            loginid: this.creds.loginid,
        };
    }

    async portfolio() {
        const positions = await deriv.listRecentOpenContracts(this.creds, this.getSocketPromise());
        return positions.map(position => ({
            ...position,
            contract_id: String(position.contract_id),
            purchase_timeMs: position.purchase_time,
            expiry_timeMs: position.expiry_time,
            loginid: this.creds.loginid,
        }));
    }

    async sell(contractId) {
        try {
            const s = await deriv.sellContract(this.creds, { contract_id: contractId }, this.getSocketPromise());
            return { sold_for: s.sold_for };
        } catch (e) {
            if (e && /timed out|connection/i.test(String(e.message))) return { outcome: 'unknown' };
            throw e;
        }
    }
}

module.exports = { DerivBroker };

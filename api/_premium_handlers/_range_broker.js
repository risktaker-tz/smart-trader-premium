/**
 * Range Trader — Deriv broker adapter implementing the engine's Broker
 * interface on top of the proven OTP → short-lived authenticated WebSocket
 * pattern (api/_premium_handlers/_deriv.js). Sockets are opened per operation
 * batch and closed after — never held open to idle (Cloudflare DO quota safe).
 * Every response records broker-accepted timestamps; nothing is assumed.
 */
const deriv = require('./_deriv');
const { authorizePurchase } = require('./_purchase_authorization');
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
    constructor(creds, supabase) {
        this.creds = creds;
        this.supabase = supabase;
        this.cooldownUntil = 0;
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
        return this.socketPromise ??= this.openConnection().then(socket => {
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

    checkCooldown() {
        const remaining = this.cooldownUntil - Date.now();
        if (remaining <= 0) return;
        throw Object.assign(new Error('Deriv requested a connection cooldown.'), {
            statusCode: 429,
            brokerStage: 'range_cooldown',
            brokerRateLimited: true,
            retryAtMs: this.cooldownUntil,
            retryAfterSeconds: Math.ceil(remaining / 1000),
        });
    }

    async rememberCooldown(error) {
        if (!error?.brokerRateLimited || error.brokerStage === 'range_cooldown' || error.rangeCooldownRecorded) return;
        error.rangeCooldownRecorded = true;
        this.cooldownUntil = Math.max(this.cooldownUntil, error.retryAtMs ?? Date.now() + 60_000);
        if (!this.supabase) return;
        const until = new Date(this.cooldownUntil).toISOString();
        try {
            const { error: storeError } = await this.supabase.from('deriv_connections')
                .update({ range_cooldown_until: until }).eq('id', this.creds.connectionId)
                .or(`range_cooldown_until.is.null,range_cooldown_until.lt.${until}`);
            if (storeError) throw storeError;
        } catch {
            // The broker error still carries its deadline to the scheduler.
            console.warn('Unable to persist the Range Trader Deriv cooldown');
        }
    }

    async openConnection() {
        if (this.supabase) {
            const { data, error } = await this.supabase.from('deriv_connections').select('range_cooldown_until')
                .eq('id', this.creds.connectionId).single();
            if (error) throw error;
            const storedUntil = Date.parse(data.range_cooldown_until || '');
            if (Number.isFinite(storedUntil)) this.cooldownUntil = Math.max(this.cooldownUntil, storedUntil);
        }
        this.checkCooldown();
        try {
            return await deriv.connectAuthenticatedSocket(this.creds);
        } catch (error) {
            await this.rememberCooldown(error);
            throw error;
        }
    }

    async withSocket(callback) {
        const batched = this.batched;
        this.checkCooldown();
        const socket = await (batched ? this.getSocketPromise() : this.openConnection());
        try {
            return await callback(socket);
        } catch (error) {
            await this.rememberCooldown(error);
            throw error;
        } finally {
            if (!batched) {
                try { socket.close(); } catch { /* Already closed. */ }
            }
        }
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
        const p = await this.withSocket(socket => deriv.getProposal(this.creds, {
            amount: req.amount,
            basis: req.basis,
            contract_type: req.contract_type,
            currency: req.currency,
            duration: req.duration,
            duration_unit: req.duration_unit,
            symbol: req.symbol,
            barrier: req.barrier,
            barrier2: req.barrier2,
        }, Promise.resolve(socket)));
        return { id: p.id, ask_price: p.ask_price, payout: p.payout, expiryMs: p.expiry_time, longcode: p.longcode || '' };
    }

    async buy(proposalId, maxPrice, { sessionId, generation } = {}) {
        try {
            const b = await this.withSocket(socket => deriv.buyContract(this.creds,
                {
                    proposal_id: proposalId, max_price: maxPrice,
                    authorize: () => this.supabase && this.creds.userId
                        ? authorizePurchase(this.supabase, { userId: this.creds.userId, engine: 'range', sessionId, generation, loginid: this.creds.loginid })
                        : { reason: 'unavailable' },
                }, Promise.resolve(socket)));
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
            if (e?.purchaseAuthorization || e?.brokerRateLimited || (e?.derivCode && !e.timeout)) {
                throw Object.assign(e, { brokerRejected: true });
            }
            if ((e && e.timeout) || (e && /timed out|connection/i.test(String(e.message)))) {
                return { outcome: 'unknown' };
            }
            throw e;
        }
    }

    async openContract(contractId) {
        const c = await this.withSocket(socket => deriv.getContractStatus(this.creds, contractId, Promise.resolve(socket)));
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
        const positions = await this.withSocket(socket => deriv.listRecentOpenContracts(this.creds, Promise.resolve(socket)));
        return positions.map(position => ({
            ...position,
            contract_id: String(position.contract_id),
            purchase_timeMs: position.purchase_time,
            expiry_timeMs: position.expiry_time,
            loginid: this.creds.loginid,
        }));
    }

    async listRecentSettledContracts() {
        const rows = await this.withSocket(socket => deriv.listRecentSettledContracts(this.creds, Promise.resolve(socket)));
        return rows.map(row => ({
            ...row,
            contract_id: String(row.contract_id),
            purchase_timeMs: row.purchase_time,
            expiry_timeMs: row.expiry_time,
            loginid: this.creds.loginid,
        }));
    }

    async sell(contractId) {
        try {
            const s = await this.withSocket(socket => deriv.sellContract(this.creds, { contract_id: contractId }, Promise.resolve(socket)));
            return { sold_for: s.sold_for };
        } catch (e) {
            if (e?.brokerRateLimited) throw e;
            if (e && /timed out|connection/i.test(String(e.message))) return { outcome: 'unknown' };
            throw e;
        }
    }
}

module.exports = { DerivBroker };

/**
 * Range Trader — Deriv broker adapter implementing the engine's Broker
 * interface on top of the proven OTP → short-lived authenticated WebSocket
 * pattern (api/_premium_handlers/_deriv.js). Sockets are opened per operation
 * batch and closed after — never held open to idle (Cloudflare DO quota safe).
 * Every response records broker-accepted timestamps; nothing is assumed.
 */
const deriv = require('./_deriv');

const toMs = (seconds) => (seconds == null ? null : Number(seconds) * 1000);

class DerivBroker {
    /** creds: { token, loginid } — decrypted server-side, never logged. */
    constructor(creds) {
        this.creds = creds;
    }

    async identity() {
        // Authorize once to read account identity + balance.
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { authorize: this.creds.token });
            const a = response.authorize || {};
            return {
                loginid: a.loginid,
                is_virtual: a.is_virtual === 1 || a.is_virtual === true,
                currency: a.currency || 'USD',
                balance: Number(a.balance) || 0,
            };
        });
    }

    async serverTimeMs() {
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { time: 1 });
            const epochMs = toMs(response.time) ?? Date.now();
            return { epochMs, measuredOffsetMs: epochMs - Date.now() };
        });
    }

    async listActiveSymbols() {
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { active_symbols: 'brief', product_type: 'basic' });
            const symbols = response.active_symbols || [];
            return symbols.map((s) => ({
                symbol: s.symbol,
                display_name: s.display_name,
                market: s.market,
                submarket: s.submarket,
                exchange_is_open: s.exchange_is_open,
                is_trading_suspended: s.is_trading_suspended,
            }));
        });
    }

    async getContractsFor(symbol, currency) {
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { contracts_for: symbol, currency, product_type: 'basic' });
            const available = (response.contracts_for && response.contracts_for.available) || [];
            return available.map((f) => ({
                contract_type: f.contract_type,
                duration_ranges: (f.duration_range || []).map((d) => ({
                    duration_unit: d.duration_unit,
                    min: Number(d.min) || 0,
                    max: Number(d.max) || 0,
                })),
                sell_supported: (f.passthrough && f.passthrough.sell_supported) || undefined,
            }));
        });
    }

    async propose(req) {
        const p = await deriv.getProposal(this.creds, {
            amount: req.amount,
            contract_type: req.contract_type,
            currency: req.currency,
            duration: req.duration,
            duration_unit: req.duration_unit,
            symbol: req.symbol,
            barrier: req.barrier,
        });
        return { id: p.id, ask_price: p.ask_price, payout: p.payout, expiryMs: null, longcode: p.longcode || '' };
    }

    async buy(proposalId, maxPrice) {
        try {
            const b = await deriv.buyContract(this.creds, { proposal_id: proposalId, max_price: maxPrice });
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
            if ((e && (e.timeout || e.derivCode)) || (e && /timed out|connection/i.test(String(e.message)))) {
                return { outcome: 'unknown' };
            }
            throw e;
        }
    }

    async openContract(contractId) {
        const c = await deriv.getContractStatus(this.creds, contractId);
        const settled = c.is_settled;
        const status = c.status === 'sold' ? 'sold' : c.status === 'won' ? 'won' : c.status === 'lost' ? 'lost' : settled ? 'lost' : 'open';
        return {
            contract_id: c.contract_id,
            status,
            is_expired: c.is_expired === true,
            is_valid_to_sell: c.is_valid_to_sell === true && !settled,
            profit: c.profit ?? 0,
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
        return deriv.listRecentOpenContracts(this.creds);
    }

    async sell(contractId) {
        try {
            const s = await deriv.sellContract(this.creds, { contract_id: contractId });
            return { sold_for: s.sold_for };
        } catch (e) {
            if (e && /timed out|connection/i.test(String(e.message))) return { outcome: 'unknown' };
            throw e;
        }
    }
}

module.exports = { DerivBroker };

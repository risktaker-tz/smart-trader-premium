/**
 * Range Trader — Deriv broker adapter implementing the engine's Broker
 * interface on top of the proven OTP → short-lived authenticated WebSocket
 * pattern (api/_premium_handlers/_deriv.js). Sockets are opened per operation
 * batch and closed after — never held open to idle (Cloudflare DO quota safe).
 * Every response records broker-accepted timestamps; nothing is assumed.
 */
const deriv = require('./_deriv');

const toMs = (seconds) => (seconds == null ? null : Number(seconds) * 1000);
const durationSeconds = { s: 1, m: 60, h: 3600, d: 86400 };

const contractDurationRanges = (contract) => {
    const parts = [contract.min_contract_duration, contract.max_contract_duration].map(value => /^(\d+)([smhdt])$/.exec(value || ''));
    if (parts.some(part => !part)) return [];
    const [, lower, lowerUnit] = parts[0];
    const [, upper, upperUnit] = parts[1];
    if (lowerUnit === 't' || upperUnit === 't') return [];

    const minimum = Number(lower) * durationSeconds[lowerUnit];
    const maximum = Number(upper) * durationSeconds[upperUnit];
    return Object.entries(durationSeconds).flatMap(([duration_unit, factor]) => {
        const min = Math.max(1, Math.ceil(minimum / factor));
        const max = Math.floor(maximum / factor);
        return min <= max ? [{ duration_unit, min, max }] : [];
    });
};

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
    const families = new Map();
    for (const contract of available) {
        const type = contract.contract_type;
        if (!type) continue;
        const family = families.get(type) || { contract_type: type, duration_ranges: [] };
        for (const range of contractDurationRanges(contract)) {
            if (!family.duration_ranges.some(item =>
                item.duration_unit === range.duration_unit && item.min === range.min && item.max === range.max
            )) family.duration_ranges.push(range);
        }
        if (contract.passthrough?.sell_supported) family.sell_supported = true;
        families.set(type, family);
    }
    return [...families.values()];
}

class DerivBroker {
    /** creds: { token, loginid } — decrypted server-side, never logged. */
    constructor(creds) {
        this.creds = creds;
    }

    async identity() {
        // The OTP already binds the socket to the requested account.
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { balance: 1 });
            const account = response.balance;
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
        return deriv.withSocket(this.creds, async (socket) => {
            const response = await deriv.sendDeriv(socket, { time: 1 });
            const epochMs = toMs(response.time) ?? Date.now();
            return { epochMs, measuredOffsetMs: epochMs - Date.now() };
        });
    }

    async listActiveSymbols() {
        return deriv.withSocket(this.creds, readActiveSymbols);
    }

    async getContractsFor(symbol) {
        return deriv.withSocket(this.creds, socket => readContractFamilies(socket, symbol));
    }

    async getCatalog(symbol) {
        return deriv.withSocket(this.creds, async (socket) => {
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
        });
        return { id: p.id, ask_price: p.ask_price, payout: p.payout, expiryMs: p.expiry_time, longcode: p.longcode || '' };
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
        const positions = await deriv.listRecentOpenContracts(this.creds);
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
            const s = await deriv.sellContract(this.creds, { contract_id: contractId });
            return { sold_for: s.sold_for };
        } catch (e) {
            if (e && /timed out|connection/i.test(String(e.message))) return { outcome: 'unknown' };
            throw e;
        }
    }
}

module.exports = { DerivBroker };

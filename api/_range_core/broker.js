"use strict";
/**
 * Range Trader — broker adapter interface + mock broker.
 *
 * The engine never talks to Deriv directly: it programs against `Broker`.
 * Two implementations ship:
 *  - `MockBroker`: deterministic, latency/drift/failure injectable (tests).
 *  - `DerivBroker` (api-side adapter): the proven OTP → short-lived
 *    authenticated WebSocket pattern from api/_premium_handlers/_deriv.js,
 *    with the transport injectable so the same code runs on Node (`ws`) and
 *    Cloudflare Workers (global WebSocket).
 *
 * No claim of exact-second fills or guaranteed candle-boundary expiry: every
 * response records submitted vs broker-accepted timestamps and actual expiry.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.MockBroker = void 0;
class MockBroker {
    constructor(cfg) {
        this.prices = new Map();
        this.step = 0;
        this.nextContractId = 1000;
        this.contracts = new Map();
        this.pendingProposals = new Map();
        this.stats = { buys: 0, sells: 0, proposals: 0, lostResponses: 0 };
        /** Test-controlled clock injected at construction. */
        this.timeSource = () => 0;
        this.cfg = { startPrice: 1000, latencyMs: 120, expiryDriftMs: 800, balance: 10000, ...cfg };
    }
    /** Deterministic price walk: every proposal decision gets a fresh walk step. */
    walk(symbol) {
        const p0 = this.prices.get(symbol) ?? this.cfg.startPrice ?? 1000;
        const p1 = this.cfg.priceWalk ? this.cfg.priceWalk(this.step, p0) : p0 + (this.step % 2 === 0 ? 1.5 : -1.5);
        this.prices.set(symbol, p1);
        return p1;
    }
    async identity() {
        return { loginid: 'VRX12345', is_virtual: true, currency: 'USD', balance: this.cfg.balance ?? 10000 };
    }
    async serverTimeMs() {
        return { epochMs: this.timeSource(), measuredOffsetMs: null };
    }
    async listActiveSymbols() {
        return (this.cfg.symbols ?? [
            { symbol: 'R_100', display_name: 'Volatility 100 Index', market: 'synthetic_index', submarket: 'continuous', exchange_is_open: 1, is_trading_suspended: 0 },
            { symbol: 'frxEURUSD', display_name: 'EUR/USD', market: 'forex', submarket: 'major', exchange_is_open: 1, is_trading_suspended: 0 },
        ]);
    }
    async getContractsFor(_symbol, _currency) {
        return (this.cfg.families ?? [
            { contract_type: 'CALL', duration_ranges: [{ duration_unit: 'm', min: 1, max: 365 }], sell_supported: true },
            { contract_type: 'PUT', duration_ranges: [{ duration_unit: 'm', min: 1, max: 365 }], sell_supported: true },
        ]);
    }
    async propose(req) {
        this.stats.proposals += 1;
        const price = this.walk(req.symbol);
        // Rise (CALL) wins when the walked price is above the reference.
        const reference = this.cfg.startPrice ?? 1000;
        const barrierUp = req.contract_type === 'CALL' ? price > reference : price < reference;
        const stake = req.amount;
        const winPayout = Math.round(stake * 1.95 * 100) / 100;
        const id = `prop-${this.nextContractId}`;
        const expiryMs = req.duration_unit === 'm' ? this.timeSource() + req.duration * 60000 : this.timeSource() + req.duration * 1000;
        this.pendingProposals.set(id, {
            id,
            ask_price: stake,
            payout: winPayout,
            expiryMs,
            longcode: `Mock ${req.contract_type} ${req.symbol} ${req.duration}${req.duration_unit}`,
            boundaryMs: expiryMs,
            barrierUp,
        });
        return this.pendingProposals.get(id);
    }
    async buy(proposalId, _maxPrice) {
        const proposal = this.pendingProposals.get(proposalId);
        if (!proposal)
            throw new Error('Unknown proposal');
        this.pendingProposals.delete(proposalId);
        this.stats.buys += 1;
        const id = `C${this.nextContractId++}`;
        const purchaseMs = this.timeSource() + (this.cfg.latencyMs ?? 0);
        const expiryMs = (proposal.expiryMs ?? purchaseMs) + (this.cfg.expiryDriftMs ?? 0);
        this.contracts.set(id, {
            contract_id: id,
            symbol: proposal.longcode.includes('R_100') ? 'R_100' : 'frxEURUSD',
            contract_type: proposal.barrierUp ? 'CALL' : 'PUT',
            stake: proposal.ask_price,
            payout: proposal.payout,
            purchaseMs,
            expiryMs,
            barrierUp: proposal.barrierUp,
            settled: false,
            status: 'open',
            sellable: true,
            loginid: 'VRX12345',
            currency: 'USD',
        });
        if (this.cfg.loseBuyResponse) {
            this.stats.lostResponses += 1;
            return { outcome: 'unknown' };
        }
        return {
            contract_id: id,
            buy_price: proposal.ask_price,
            purchase_timeMs: purchaseMs,
            expiryMs,
            longcode: proposal.longcode,
            start_timeMs: purchaseMs,
        };
    }
    async openContract(contractId) {
        const c = this.contracts.get(contractId);
        if (!c)
            throw new Error('Unknown contract');
        const now = this.timeSource();
        if (!c.settled && now >= c.expiryMs + (this.cfg.delayedSettleMs ?? 0)) {
            // Deterministic settle: rises (CALL) win on even steps.
            const won = c.barrierUp ? this.step % 2 === 0 : this.step % 2 === 1;
            this.step += 1;
            c.settled = true;
            c.status = won ? 'won' : 'lost';
        }
        return {
            contract_id: c.contract_id,
            status: c.settled ? c.status : 'open',
            is_expired: c.settled,
            is_valid_to_sell: !c.settled && c.sellable && now < c.expiryMs,
            profit: c.settled ? (c.status === 'won' ? round2(c.payout - c.stake) : round2(-c.stake)) : 0,
            stake: c.stake,
            payout: c.payout,
            purchase_timeMs: c.purchaseMs,
            expiry_timeMs: c.expiryMs,
            sell_price: !c.settled ? round2(c.stake * 0.97) : null,
            observedTerminalMs: c.settled ? Math.max(now, c.expiryMs) : null,
            currency: c.currency,
            symbol: c.symbol,
            contract_type: c.contract_type,
            loginid: c.loginid,
        };
    }
    async portfolio() {
        return [...this.contracts.values()]
            .filter(c => !c.settled && c.status === 'open')
            .map(c => ({
            contract_id: c.contract_id,
            symbol: c.symbol,
            contract_type: c.contract_type,
            stake: c.stake,
            purchase_timeMs: c.purchaseMs,
            expiry_timeMs: c.expiryMs,
            loginid: c.loginid,
            currency: c.currency,
        }));
    }
    async listRecentSettledContracts() {
        const hidden = new Set(this.cfg.hideSettledFromHistory ?? []);
        const settled = [...this.contracts.values()]
            .filter(c => c.settled && !hidden.has(c.contract_id))
            .sort((a, b) => b.purchaseMs - a.purchaseMs);
        const limit = this.cfg.settledHistoryLimit ?? Number.POSITIVE_INFINITY;
        const computed = settled.slice(0, limit).map(c => ({
            contract_id: c.contract_id,
            symbol: c.symbol,
            contract_type: c.contract_type,
            stake: c.stake,
            payout: c.payout,
            profit: c.status === 'won' ? round2(c.payout - c.stake) : round2(-c.stake),
            purchase_timeMs: c.purchaseMs,
            expiry_timeMs: c.expiryMs,
            loginid: c.loginid,
            currency: c.currency,
        }));
        return [...(this.cfg.seedHistory ?? []), ...computed].slice(0, limit);
    }
    async sell(contractId) {
        const c = this.contracts.get(contractId);
        if (!c)
            throw new Error('Unknown contract');
        if (this.cfg.rejectSellFor?.includes(contractId))
            throw new Error('Not available to sell');
        if (c.settled || !c.sellable)
            throw new Error('Contract is not open for sale');
        this.stats.sells += 1;
        c.settled = true;
        c.status = 'sold';
        const soldFor = round2(c.stake * 0.97);
        return { sold_for: soldFor };
    }
    /** Test hook: force-settle a contract a given way (late settlement sim). */
    forceSettle(contractId, status) {
        const c = this.contracts.get(contractId);
        if (c) {
            c.settled = true;
            c.status = status;
        }
    }
}
exports.MockBroker = MockBroker;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

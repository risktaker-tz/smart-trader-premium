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

import { ContractStatus, DurationUnit } from './types';

export interface SymbolInfo {
    symbol: string;
    display_name: string;
    market: string;
    submarket: string;
    exchange_is_open: number;
    is_trading_suspended: number;
}

export interface ContractFamilyInfo {
    contract_type: string;
    /** e.g. [{ duration_unit: 'm', min: 1, max: 365 }] */
    duration_ranges: { duration_unit: DurationUnit; min: number; max: number }[];
    /** Whether early sell is offered for this family. */
    sell_supported?: boolean;
}

export interface ProposalRequest {
    accountCurrency: string;
    amount: number;
    basis: 'stake';
    contract_type: string;
    currency: string;
    duration: number;
    duration_unit: DurationUnit;
    symbol: string;
    barrier?: string;
    barrier2?: string;
    barrier_offset?: number;
    loginid: string;
}

export interface Proposal {
    id: string;
    ask_price: number;
    payout: number;
    /** Broker-computed expiry for this proposal (epoch ms), if returned. */
    expiryMs: number | null;
    longcode: string;
}

export interface BuyResult {
    contract_id: string;
    buy_price: number;
    purchase_timeMs: number | null;
    /** Broker-confirmed expiry (epoch ms). */
    expiryMs: number | null;
    longcode: string;
    start_timeMs: number | null;
}

export interface OpenContractView {
    contract_id: string;
    status: ContractStatus;
    is_expired: boolean;
    is_valid_to_sell: boolean;
    profit: number;
    stake: number;
    payout: number | null;
    purchase_timeMs: number | null;
    expiry_timeMs: number | null;
    sell_price: number | null;
    /** Broker epoch at which settlement was observed terminal (reconcile time). */
    observedTerminalMs: number | null;
    currency: string;
    symbol: string;
    contract_type: string;
    loginid: string;
}

export interface PortfolioPosition {
    contract_id: string;
    symbol: string;
    contract_type: string;
    stake: number;
    purchase_timeMs: number | null;
    expiry_timeMs: number | null;
    loginid: string;
    currency: string;
}

export interface BrokerIdentity {
    loginid: string;
    is_virtual: boolean;
    currency: string;
    balance: number;
}

export interface Broker {
    identity(): Promise<BrokerIdentity>;
    serverTimeMs(): Promise<{ epochMs: number; measuredOffsetMs: number | null }>;
    listActiveSymbols(): Promise<SymbolInfo[]>;
    getContractsFor(symbol: string, currency: string): Promise<ContractFamilyInfo[]>;
    getCatalog?(symbol: string): Promise<{ symbols: SymbolInfo[]; families: ContractFamilyInfo[] }>;
    propose(req: ProposalRequest): Promise<Proposal>;
    buy(proposalId: string, maxPrice: number): Promise<BuyResult | { outcome: 'unknown' }>;
    openContract(contractId: string): Promise<OpenContractView>;
    portfolio(): Promise<PortfolioPosition[]>;
    /** Most recent settled contracts (bounded history) for unknown-buy reconciliation. */
    listRecentSettledContracts(): Promise<SettledHistoryPosition[]>;
    sell(contractId: string): Promise<{ sold_for: number; error?: string } | { outcome: 'unknown' }>;
}

/**
 * A settled contract as reported by the broker's bounded history (the
 * profit_table window). An unknown buy that already settled never appears in
 * the open portfolio, so reconciliation needs this evidence before it may
 * declare the buy "not executed".
 */
export interface SettledHistoryPosition {
    contract_id: string;
    symbol: string;
    contract_type: string;
    stake: number;
    payout: number | null;
    profit: number | null;
    purchase_timeMs: number | null;
    expiry_timeMs: number | null;
    loginid: string;
    currency: string;
}

/* ------------------------------------------------------------------ */
/* Mock broker — deterministic, controllable failure/drift injection   */
/* ------------------------------------------------------------------ */

export interface MockBrokerConfig {
    startPrice?: number;
    /** Per-decision price walk (deterministic when seed is fixed). */
    priceWalk?: (step: number, price: number) => number;
    /** Broker accepts proposals with this much processing latency (ms). */
    latencyMs?: number;
    /** Contract expiry lands this many ms after the requested boundary. */
    expiryDriftMs?: number;
    /** Broker reports the contract open this many ms past expiry (late settle). */
    delayedSettleMs?: number;
    /** Drop the buy response → engine must reconcile (BUY_OUTCOME_UNKNOWN). */
    loseBuyResponse?: boolean;
    /** Reject sells for these contract ids. */
    rejectSellFor?: string[];
    /** Contract families advertised in contracts_for. */
    families?: ContractFamilyInfo[];
    symbols?: SymbolInfo[];
    balance?: number;
    /** Bounded history window for listRecentSettledContracts (profit_table limit). */
    settledHistoryLimit?: number;
    /** Contract ids kept out of the settled history (window-coverage simulation). */
    hideSettledFromHistory?: string[];
    /** Synthetic settled-history rows prepended for reconciliation tests. */
    seedHistory?: SettledHistoryPosition[];
}

export class MockBroker implements Broker {
    private prices = new Map<string, number>();
    private step = 0;
    private nextContractId = 1000;
    private contracts = new Map<
        string,
        {
            contract_id: string;
            symbol: string;
            contract_type: string;
            stake: number;
            payout: number;
            purchaseMs: number;
            expiryMs: number;
            barrierUp: boolean;
            settled: boolean;
            status: ContractStatus;
            sellable: boolean;
            loginid: string;
            currency: string;
        }
    >();
    private pendingProposals = new Map<string, Proposal & { boundaryMs: number; barrierUp: boolean }>();
    public stats = { buys: 0, sells: 0, proposals: 0, lostResponses: 0 };
    public cfg: MockBrokerConfig;

    constructor(cfg: MockBrokerConfig) {
        this.cfg = { startPrice: 1000, latencyMs: 120, expiryDriftMs: 800, balance: 10000, ...cfg };
    }

    /** Deterministic price walk: every proposal decision gets a fresh walk step. */
    private walk(symbol: string): number {
        const p0 = this.prices.get(symbol) ?? this.cfg.startPrice ?? 1000;
        const p1 = this.cfg.priceWalk ? this.cfg.priceWalk(this.step, p0) : p0 + (this.step % 2 === 0 ? 1.5 : -1.5);
        this.prices.set(symbol, p1);
        return p1;
    }

    async identity(): Promise<BrokerIdentity> {
        return { loginid: 'VRX12345', is_virtual: true, currency: 'USD', balance: this.cfg.balance ?? 10000 };
    }

    async serverTimeMs(): Promise<{ epochMs: number; measuredOffsetMs: null }> {
        return { epochMs: this.timeSource(), measuredOffsetMs: null };
    }

    /** Test-controlled clock injected at construction. */
    timeSource: () => number = () => 0;

    async listActiveSymbols(): Promise<SymbolInfo[]> {
        return (
            this.cfg.symbols ?? [
                { symbol: 'R_100', display_name: 'Volatility 100 Index', market: 'synthetic_index', submarket: 'continuous', exchange_is_open: 1, is_trading_suspended: 0 },
                { symbol: 'frxEURUSD', display_name: 'EUR/USD', market: 'forex', submarket: 'major', exchange_is_open: 1, is_trading_suspended: 0 },
            ]
        );
    }

    async getContractsFor(_symbol: string, _currency: string): Promise<ContractFamilyInfo[]> {
        return (
            this.cfg.families ?? [
                { contract_type: 'CALL', duration_ranges: [{ duration_unit: 'm', min: 1, max: 365 }], sell_supported: true },
                { contract_type: 'PUT', duration_ranges: [{ duration_unit: 'm', min: 1, max: 365 }], sell_supported: true },
            ]
        );
    }

    async propose(req: ProposalRequest): Promise<Proposal> {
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
        return this.pendingProposals.get(id)!;
    }

    async buy(proposalId: string, _maxPrice: number): Promise<BuyResult | { outcome: 'unknown' }> {
        const proposal = this.pendingProposals.get(proposalId);
        if (!proposal) throw new Error('Unknown proposal');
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

    async openContract(contractId: string): Promise<OpenContractView> {
        const c = this.contracts.get(contractId);
        if (!c) throw new Error('Unknown contract');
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

    async portfolio(): Promise<PortfolioPosition[]> {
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

    async listRecentSettledContracts(): Promise<SettledHistoryPosition[]> {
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

    async sell(contractId: string): Promise<{ sold_for: number } | { outcome: 'unknown' }> {
        const c = this.contracts.get(contractId);
        if (!c) throw new Error('Unknown contract');
        if (this.cfg.rejectSellFor?.includes(contractId)) throw new Error('Not available to sell');
        if (c.settled || !c.sellable) throw new Error('Contract is not open for sale');
        this.stats.sells += 1;
        c.settled = true;
        c.status = 'sold';
        const soldFor = round2(c.stake * 0.97);
        return { sold_for: soldFor };
    }

    /** Test hook: force-settle a contract a given way (late settlement sim). */
    forceSettle(contractId: string, status: 'won' | 'lost'): void {
        const c = this.contracts.get(contractId);
        if (c) {
            c.settled = true;
            c.status = status;
        }
    }
}

const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

// ═══════════════════════════════════════════════════════════════════════
// TRADING LAB — OVER & UNDER AUTOMATION: TRADING CYCLES (EXECUTION MODES)
//
// Session vs cycle (master prompt §1/§2 — the two levels of operation):
//   • The AUTOMATION SESSION runs from Start until the user clicks Stop.
//     It spans multiple trading cycles and is NEVER ended by a cycle
//     boundary.
//   • A TRADING CYCLE is one execution period under the selected
//     execution mode, authorized by entry signal(s). Take Profit, Stop
//     Loss and Trade Limit are TRADING-CYCLE BOUNDARIES (§10.4): they end
//     the current cycle — finalize its accounting, revoke its entry
//     authorizations, return to analysis — and the session then waits
//     for the next fresh authorization to begin the next cycle
//     automatically. Only the user's manual Stop ends the session.
//
// Boundary scope (§6.4, determined from the existing application): the
// tool's Take Profit / Stop Loss / Trade Limit live on the SHARED master
// session (Both mode's two lanes both settle into it), so the cycle they
// bound is the SHARED trading cycle. Everything side-specific stays
// side-specific: entry authorization, signal machines, per-lane money
// management.
//
// The established risk formulas are REUSED verbatim —
// processTradeResult/evaluateSessionRiskStops evaluate the cycle's OWN
// session (same >=, <=, settled-trade-counting semantics), so a boundary
// means exactly what it always meant, scoped to the cycle instead of the
// whole automation session. The cumulative master session keeps pure
// accounting (stops zeroed) and the per-lane money management is
// untouched.
// ═══════════════════════════════════════════════════════════════════════

import {
    DEFAULT_SESSION,
    processTradeResult,
    type ContractTypeConfig,
    type SessionState,
} from './digit-trading-engine';
import type { OuaSide } from './over-under-automation-engine';

export type OuaCycleSnapshot = {
    /** The CURRENT cycle's settled P&L (resets at every boundary). */
    cyclePnl: number;
    /** Settled trades of the current cycle (the established trade-limit
     * counting: settled trades). */
    cycleTrades: number;
    cycleWins: number;
    cycleLosses: number;
    /** Per-side entry authorization — an authorized side continues its
     * back-to-back execution without a new histogram signal. */
    authorized: { over: boolean; under: boolean };
    completedCycles: number;
    /** The most recent boundary reason ('Take Profit reached', …). */
    lastBoundary: string | null;
};

export type OuaCycleSettlement = {
    /** Non-null when THIS settlement ended the current trading cycle. */
    boundary: string | null;
    /** True when the cycle was finalized on this settlement (accounting
     * reset + all authorizations revoked). */
    finalized: boolean;
    cycle: OuaCycleSnapshot;
};

const freshCycleSession = (config: ContractTypeConfig): SessionState => ({
    ...DEFAULT_SESSION,
    isRunning: true,
    currentStake: config.baseStake,
});

/** The SHARED trading cycle's risk config: the user's TP/SL/trade limit
 * with money management neutralized — the cycle session is boundary
 * accounting only (stakes live in the per-lane sessions, untouched). */
export const ouaCycleRiskConfig = (config: ContractTypeConfig): ContractTypeConfig => ({
    ...config,
    mmType: 'none',
    activationTrigger: null,
});

/** The cumulative master session's config: the same neutralization PLUS
 * zeroed stops — the session is pure accounting and must never be
 * stopped by a cycle boundary (master prompt §2.3/§10.4). */
export const ouaMasterAccountingConfig = (config: ContractTypeConfig): ContractTypeConfig => ({
    ...ouaCycleRiskConfig(config),
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
});

/**
 * Per-side entry authorization + the SHARED trading cycle's accounting.
 *
 * One instance per automation session (created on Start, torn down on
 * manual Stop). Every new cycle receives fresh authorization according
 * to the selected execution mode (§9.3): the lab authorizes a side when
 * its machine issues the cycle's first valid signal (continuous modes)
 * or consumes one handoff per trade ('conditions'), and revokes on a
 * cycle boundary, a market re-assignment, a completed recovery
 * ('continuous_recovery_analysis') or manual Stop — a stale
 * authorization can never cross into a new cycle or an unrelated
 * market.
 */
export class OuaCycleController {
    private cycleSession: SessionState;
    private readonly authorized: Record<OuaSide, boolean> = { over: false, under: false };
    private completedCycles = 0;
    private lastBoundary: string | null = null;
    private pendingBoundary: string | null = null;

    get isClosing(): boolean {
        return this.pendingBoundary !== null;
    }

    /** Live config getter — the user's TP/SL/limit edits apply to the
     * running cycle exactly as they always applied to the session. */
    constructor(private readonly configOf: () => ContractTypeConfig) {
        this.cycleSession = freshCycleSession(configOf());
    }

    authorizeSide(side: OuaSide): void {
        if (!this.isClosing) this.authorized[side] = true;
    }

    isSideAuthorized(side: OuaSide): boolean {
        return this.authorized[side];
    }

    revokeSide(side: OuaSide): void {
        this.authorized[side] = false;
    }

    revokeAll(): void {
        this.authorized.over = false;
        this.authorized.under = false;
    }

    /** Settled trades of the CURRENT cycle — the pre-purchase trade-limit
     * gate reads this (in-flight contracts are added by the caller, the
     * established gate shape). */
    get cycleTrades(): number {
        return this.cycleSession.totalTrades;
    }

    /** Keep overlapping contracts in their original cycle while the boundary drains. */
    recordSettlement(profit: number, outstanding = 0): OuaCycleSettlement {
        const result = processTradeResult(profit, ouaCycleRiskConfig(this.configOf()), this.cycleSession);
        this.cycleSession = result.session;
        if (!this.isClosing && result.shouldStop && result.stopReason) {
            this.pendingBoundary = result.stopReason;
            this.revokeAll();
        }
        return this.finishClosingIfDrained(outstanding)
            ?? { boundary: this.pendingBoundary, finalized: false, cycle: this.snapshot() };
    }

    finishClosingIfDrained(outstanding: number): OuaCycleSettlement | null {
        if (!this.pendingBoundary || outstanding > 0) return null;
        const boundary = this.pendingBoundary;
        this.pendingBoundary = null;
        this.lastBoundary = boundary;
        this.completedCycles += 1;
        this.cycleSession = freshCycleSession(this.configOf());
        return { boundary, finalized: true, cycle: this.snapshot() };
    }

    snapshot(): OuaCycleSnapshot {
        return {
            cyclePnl: this.cycleSession.sessionPnl,
            cycleTrades: this.cycleSession.totalTrades,
            cycleWins: this.cycleSession.wins,
            cycleLosses: this.cycleSession.losses,
            authorized: { over: this.authorized.over, under: this.authorized.under },
            completedCycles: this.completedCycles,
            lastBoundary: this.lastBoundary,
        };
    }

    /** New automation session (Start) or manual-Stop teardown: fresh
     * cycle accounting, no authorizations, no boundary history. */
    reset(): void {
        this.cycleSession = freshCycleSession(this.configOf());
        this.revokeAll();
        this.completedCycles = 0;
        this.lastBoundary = null;
        this.pendingBoundary = null;
    }
}

// ═══════════════════════════════════════════════════════════════════════
// Over & Under Automation — TRADING CYCLES (execution modes) tests.
//
// Master prompt §13 (deterministic, mocked — no real trades):
//   TEST A — default mode: a first signal authorizes the side; the
//            authorization persists across back-to-back settlements.
//   TEST B — Take Profit ends the CYCLE, not the session: finalize,
//            revoke authorizations, reset cycle accounting; the next
//            cycle starts fresh and the session keeps running.
//   TEST C — Stop Loss: same lifecycle.
//   TEST D — Trade Limit: same lifecycle; the cycle counter resets.
//   TEST E — mode config helpers: the cycle config keeps the user's
//            TP/SL/limit with MM neutralized; the master accounting
//            config zeroes the stops (the session never stops).
//   TEST F — recovery mode gate: the established
//            shouldResumeAnalysisAfterCycleReset semantic.
//   TEST G — Both mode: per-side authorization independence; a SHARED
//            boundary revokes both sides; no cross-side leakage.
//   TEST H — manual stop: reset() leaves nothing authorized or carried.
//   TEST I — race safety: a finalized cycle cannot be revived by later
//            settlements; re-authorization works; cycle accounting never
//            leaks into cumulative session accounting.
// ═══════════════════════════════════════════════════════════════════════

import { DEFAULT_CONFIG, type ContractTypeConfig } from '../digit-trading-engine';
import { shouldResumeAnalysisAfterCycleReset } from '../digit-trading-engine';
import {
    OuaCycleController,
    ouaCycleRiskConfig,
    ouaMasterAccountingConfig,
} from '../over-under-automation-cycles';

const makeConfig = (overrides: Partial<ContractTypeConfig> = {}): ContractTypeConfig => ({
    ...DEFAULT_CONFIG,
    prediction: 'over',
    executionMode: 'continuous',
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
    ...overrides,
});

const makeController = (config: ContractTypeConfig) => {
    let current = config;
    const controller = new OuaCycleController(() => current);
    return {
        controller,
        setConfig: (next: Partial<ContractTypeConfig>) => { current = { ...current, ...next }; },
    };
};

describe('TEST A — default mode: first signal authorizes back-to-back execution', () => {
    it('an authorized side stays authorized across settlements while no boundary is reached', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 50 }));
        expect(controller.isSideAuthorized('over')).toBe(false);
        // The cycle's FIRST valid signal (machine handoff) authorizes:
        controller.authorizeSide('over');
        expect(controller.isSideAuthorized('over')).toBe(true);
        // Back-to-back settlements — the authorization persists; no
        // fresh histogram signal is required between trades.
        controller.recordSettlement(1.5);
        controller.recordSettlement(-0.8);
        controller.recordSettlement(2.2);
        expect(controller.isSideAuthorized('over')).toBe(true);
        expect(controller.snapshot().cycleTrades).toBe(3);
    });

    it('an unauthorized side never becomes authorized by settlements alone', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 50 }));
        controller.recordSettlement(3);
        controller.recordSettlement(3);
        expect(controller.isSideAuthorized('over')).toBe(false);
        expect(controller.isSideAuthorized('under')).toBe(false);
    });

    it('the current cycle accumulates its own P&L and trade count', () => {
        const { controller } = makeController(makeConfig());
        controller.authorizeSide('over');
        controller.recordSettlement(2);
        controller.recordSettlement(-1);
        const cycle = controller.snapshot();
        expect(cycle.cyclePnl).toBeCloseTo(1, 10);
        expect(cycle.cycleTrades).toBe(2);
        expect(cycle.cycleWins).toBe(1);
        expect(cycle.cycleLosses).toBe(1);
        expect(cycle.completedCycles).toBe(0);
    });
});

describe('TEST B — Take Profit ends the cycle, not the session', () => {
    it('crossing the configured take profit finalizes the cycle and revokes every authorization', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 10 }));
        controller.authorizeSide('over');
        controller.authorizeSide('under');
        expect(controller.recordSettlement(4).boundary).toBeNull();
        expect(controller.recordSettlement(4).boundary).toBeNull();
        const outcome = controller.recordSettlement(3); // cycle P&L 11 ≥ 10
        expect(outcome.boundary).toBe('Take Profit reached');
        expect(outcome.finalized).toBe(true);
        // The completed cycle's authorizations are gone — both sides must
        // return to analysis and earn a FRESH first signal.
        expect(controller.isSideAuthorized('over')).toBe(false);
        expect(controller.isSideAuthorized('under')).toBe(false);
        // Cycle-scoped accounting reset — the cumulative session
        // accounting is the master session's business, never reset here.
        expect(outcome.cycle.cyclePnl).toBe(0);
        expect(outcome.cycle.cycleTrades).toBe(0);
        expect(outcome.cycle.completedCycles).toBe(1);
        expect(outcome.cycle.lastBoundary).toBe('Take Profit reached');
    });

    it('the NEXT cycle starts from zero — the previous cycle\u2019s profit is not carried', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 10 }));
        controller.authorizeSide('over');
        controller.recordSettlement(10); // boundary
        // New cycle: a small win must NOT re-trigger the boundary.
        const next = controller.recordSettlement(2);
        expect(next.boundary).toBeNull();
        expect(next.cycle.cyclePnl).toBeCloseTo(2, 10);
        expect(next.cycle.cycleTrades).toBe(1);
    });

    it('exactly at the take profit the boundary fires (established >= semantics)', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 10 }));
        controller.authorizeSide('over');
        expect(controller.recordSettlement(10).boundary).toBe('Take Profit reached');
    });
});

describe('TEST C — Stop Loss ends the cycle, not the session', () => {
    it('reaching the configured stop loss finalizes the cycle and returns to analysis', () => {
        const { controller } = makeController(makeConfig({ stopLoss: 10 }));
        controller.authorizeSide('under');
        expect(controller.recordSettlement(-4).boundary).toBeNull();
        expect(controller.recordSettlement(-4).boundary).toBeNull();
        const outcome = controller.recordSettlement(-3); // cycle P&L -11 ≤ -10
        expect(outcome.boundary).toBe('Stop Loss reached');
        expect(outcome.finalized).toBe(true);
        expect(controller.isSideAuthorized('under')).toBe(false);
        expect(outcome.cycle.completedCycles).toBe(1);
        expect(outcome.cycle.lastBoundary).toBe('Stop Loss reached');
    });
});

describe('TEST D — Trade Limit ends the cycle, not the session', () => {
    it('the settled-trade counter of the CYCLE triggers the boundary and then resets', () => {
        const { controller } = makeController(makeConfig({ tradeLimit: 3 }));
        controller.authorizeSide('over');
        expect(controller.recordSettlement(1).boundary).toBeNull();
        expect(controller.recordSettlement(-1).boundary).toBeNull();
        expect(controller.cycleTrades).toBe(2);
        const outcome = controller.recordSettlement(0.5); // third settled trade of the cycle
        expect(outcome.boundary).toBe('Trade limit reached');
        expect(controller.cycleTrades).toBe(0); // cycle counter finalized/reset
        // The fresh cycle counts from zero again — the next trade does
        // not instantly re-trigger.
        const next = controller.recordSettlement(1);
        expect(next.boundary).toBeNull();
        expect(next.cycle.cycleTrades).toBe(1);
    });
});

describe('TEST E — mode config helpers', () => {
    it('the cycle config keeps the user\u2019s TP/SL/limit and neutralizes money management', () => {
        const config = makeConfig({ takeProfit: 12.5, stopLoss: 7.25, tradeLimit: 9, mmType: 'martingale', activationTrigger: 'loss' });
        const cycleConfig = ouaCycleRiskConfig(config);
        expect(cycleConfig.takeProfit).toBe(12.5);
        expect(cycleConfig.stopLoss).toBe(7.25);
        expect(cycleConfig.tradeLimit).toBe(9);
        expect(cycleConfig.mmType).toBe('none');
        expect(cycleConfig.activationTrigger).toBeNull();
    });

    it('the master accounting config zeroes the stops — a cycle boundary can never stop the session', () => {
        const config = makeConfig({ takeProfit: 12.5, stopLoss: 7.25, tradeLimit: 9, mmType: 'martingale' });
        const masterConfig = ouaMasterAccountingConfig(config);
        expect(masterConfig.takeProfit).toBe(0);
        expect(masterConfig.stopLoss).toBe(0);
        expect(masterConfig.tradeLimit).toBe(0);
        expect(masterConfig.mmType).toBe('none');
    });

    it('boundaries behave identically under every execution mode (mode only changes authorization granting)', () => {
        const conditions = makeController(makeConfig({ executionMode: 'conditions', takeProfit: 5 }));
        conditions.controller.authorizeSide('over');
        expect(conditions.controller.recordSettlement(5).boundary).toBe('Take Profit reached');
        const recovery = makeController(makeConfig({ executionMode: 'continuous_recovery_analysis', stopLoss: 5 }));
        recovery.controller.authorizeSide('over');
        expect(recovery.controller.recordSettlement(-5).boundary).toBe('Stop Loss reached');
    });
});

describe('TEST F — analysis after recovery (mode 3 gate)', () => {
    it('uses the established resume-after-recovery semantic: only recovery analysis mode resumes analysis on an MM reset', () => {
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', true)).toBe(true);
        expect(shouldResumeAnalysisAfterCycleReset('continuous', true)).toBe(false);
        expect(shouldResumeAnalysisAfterCycleReset('conditions', true)).toBe(false);
        expect(shouldResumeAnalysisAfterCycleReset('continuous_recovery_analysis', false)).toBe(false);
    });
});

describe('TEST G — Both mode: independent sides, shared boundary', () => {
    it('sides are authorized and revoked independently', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 100 }));
        controller.authorizeSide('over');
        expect(controller.isSideAuthorized('over')).toBe(true);
        expect(controller.isSideAuthorized('under')).toBe(false);
        controller.revokeSide('over');
        expect(controller.isSideAuthorized('over')).toBe(false);
        expect(controller.isSideAuthorized('under')).toBe(false);
        controller.authorizeSide('under');
        controller.authorizeSide('over');
        controller.revokeSide('under');
        expect(controller.isSideAuthorized('over')).toBe(true); // untouched sibling
        expect(controller.isSideAuthorized('under')).toBe(false);
    });

    it('one shared cycle boundary revokes BOTH sides (the limits are shared-session scoped)', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 6 }));
        controller.authorizeSide('over');
        controller.authorizeSide('under');
        // Both lanes settle into the SHARED cycle: +2 (Over) then +5 (Under).
        expect(controller.recordSettlement(2).boundary).toBeNull();
        const outcome = controller.recordSettlement(5);
        expect(outcome.boundary).toBe('Take Profit reached');
        expect(controller.isSideAuthorized('over')).toBe(false);
        expect(controller.isSideAuthorized('under')).toBe(false);
    });

    it('an Over cycle boundary never fabricates an Under authorization (no cross-side leakage)', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5 }));
        controller.authorizeSide('over');
        controller.recordSettlement(5);
        expect(controller.isSideAuthorized('under')).toBe(false);
        expect(controller.snapshot().authorized).toEqual({ over: false, under: false });
    });
});

describe('TEST H — manual stop', () => {
    it('reset() clears authorizations, counters and boundary history — nothing carries into a new session', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5 }));
        controller.authorizeSide('over');
        controller.recordSettlement(2);
        controller.recordSettlement(3); // boundary
        controller.reset();
        const cycle = controller.snapshot();
        expect(cycle.authorized).toEqual({ over: false, under: false });
        expect(cycle.cyclePnl).toBe(0);
        expect(cycle.cycleTrades).toBe(0);
        expect(cycle.completedCycles).toBe(0);
        expect(cycle.lastBoundary).toBeNull();
    });
});

describe('TEST I — race safety and accounting isolation', () => {
    it('a finalized cycle cannot be revived: subsequent settlements run in the FRESH cycle', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5 }));
        controller.authorizeSide('over');
        expect(controller.recordSettlement(5).finalized).toBe(true);
        // Late/duplicate-ish callbacks after the boundary see the fresh
        // cycle — the old boundary cannot re-fire from stale state.
        const late = controller.recordSettlement(4);
        expect(late.boundary).toBeNull();
        expect(late.finalized).toBe(false);
        expect(controller.snapshot().completedCycles).toBe(1);
    });

    it('multiple consecutive cycles are counted and each boundary revokes again', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5 }));
        controller.authorizeSide('over');
        controller.recordSettlement(5); // cycle 1
        controller.authorizeSide('over'); // fresh first signal
        controller.recordSettlement(5); // cycle 2
        controller.authorizeSide('over'); // fresh first signal
        const third = controller.recordSettlement(5); // cycle 3
        expect(third.finalized).toBe(true);
        expect(third.cycle.completedCycles).toBe(3);
        expect(controller.isSideAuthorized('over')).toBe(false);
    });

    it('re-authorization after a boundary works (fresh first signal starts the next cycle)', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5 }));
        controller.authorizeSide('over');
        controller.recordSettlement(5);
        controller.authorizeSide('over');
        expect(controller.isSideAuthorized('over')).toBe(true);
        expect(controller.recordSettlement(1).boundary).toBeNull();
    });

    it('the controller never stops reporting a running cycle: break-even trades keep the cycle alive', () => {
        const { controller } = makeController(makeConfig({ takeProfit: 5, tradeLimit: 10 }));
        controller.authorizeSide('over');
        for (let index = 0; index < 5; index += 1) {
            expect(controller.recordSettlement(0).boundary).toBeNull();
        }
        expect(controller.snapshot().cycleTrades).toBe(5);
        expect(controller.isSideAuthorized('over')).toBe(true);
    });

    it('reads the LIVE config — a take-profit edit applies to the running cycle', () => {
        const { controller, setConfig } = makeController(makeConfig({ takeProfit: 100 }));
        controller.authorizeSide('over');
        controller.recordSettlement(3);
        setConfig({ takeProfit: 3 }); // user tightens the boundary mid-cycle
        expect(controller.recordSettlement(1).boundary).toBe('Take Profit reached');
    });
});

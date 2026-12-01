/**
 * Focused regressions — Force Sync bridge planner edge cases.
 * MASTER BRIEF §3.3: "Cover exact multiples, sub-minimum remainders,
 * unavailable units and crossed boundaries." The crossed-boundary and
 * no-supported-units SKIP branches had no direct coverage.
 */
import { BrokerDurationCaps, planBridge } from '../force-sync';

const HOUR = 3600_000;
const MIN = 60_000;

const caps = (unit: 'm' | 's' | 'h' | 'd', min: number, max: number): BrokerDurationCaps => ({ unit, min, max });

const base = {
    nowMs: 10 * HOUR + 20 * MIN,
    boundaryMs: 10 * HOUR + 30 * MIN, // 10 minutes remaining
    supportedUnits: ['m' as const],
    caps: { m: caps('m', 1, 365) },
    executionLatencyMs: 300,
    alignmentToleranceMs: 5000,
};

describe('planBridge — previously uncovered branches', () => {
    test('crossed boundary (remaining <= 0): SKIP and wait for the next full boundary', () => {
        const plan = planBridge({ ...base, nowMs: 10 * HOUR + 30 * MIN + 1 }); // boundary already passed
        expect(plan.feasible).toBe(false);
        expect(plan.waitMs).toBe(0);
        expect(plan.durationUnits).toBe(0);
        expect(plan.reason).toContain('Boundary already reached');
    });

    test('contract family with no supported duration units: SKIP', () => {
        const plan = planBridge({ ...base, supportedUnits: [] });
        expect(plan.feasible).toBe(false);
        expect(plan.reason).toContain('no supported duration units');
    });

    test('hours-only caps with a sub-hour remainder: SKIP (never a zero-unit contract)', () => {
        const plan = planBridge({
            ...base,
            supportedUnits: ['h'],
            caps: { h: caps('h', 1, 23) },
        });
        expect(plan.feasible).toBe(false);
        expect(plan.durationUnits).toBe(0);
        expect(plan.reason).toContain('below one whole h unit');
    });

    test('seconds caps allow an exact seconds bridge immediately (no rounding, no wait)', () => {
        // 4m40s remaining = exactly 280s; seconds caps cover it → buy 280s now.
        const plan = planBridge({
            ...base,
            nowMs: 10 * HOUR + 25 * MIN + 20_000, // 4m40s to the boundary
            supportedUnits: ['s', 'm'],
            caps: { s: caps('s', 15, 300), m: caps('m', 1, 365) },
        });
        expect(plan.feasible).toBe(true);
        expect(plan.waitMs).toBe(0);
        expect(plan.exactMultiple).toBe(true);
        expect(plan.durationUnit).toBe('s');
        expect(plan.durationUnits).toBe(280);
        expect(plan.targetBoundaryMs).toBe(10 * HOUR + 30 * MIN);
    });

    test('when seconds caps exclude the exact span, the owner rounding policy waits the remainder then buys whole minutes', () => {
        // 4m40s remaining, seconds capped at 15–300 but 280s is inside…
        // cap it out to force the minute policy: seconds max 200 < 280.
        const plan = planBridge({
            ...base,
            nowMs: 10 * HOUR + 25 * MIN + 20_000, // 4m40s
            supportedUnits: ['s', 'm'],
            caps: { s: caps('s', 15, 200), m: caps('m', 1, 365) },
        });
        expect(plan.feasible).toBe(true);
        expect(plan.waitMs).toBe(40_000);
        expect(plan.durationUnits).toBe(4);
        expect(plan.durationUnit).toBe('m');
        expect(plan.reason).toContain('Wait 40s');
    });
});

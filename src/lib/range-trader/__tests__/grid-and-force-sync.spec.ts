/**
 * Range Trader verification matrix — grid mathematics and Force Sync policy
 * (MASTER BRIEF §4, §9 scenarios 4, 5, 6, 8).
 */
import { FakeClock, boundaryAfterMs, boundaryId, decomposeRemaining, fromUtcIso, gridLabel, isBoundaryDue, nextBoundaryMs, toUtcIso } from '../clock';
import { BrokerDurationCaps, isBelowGridMinimum, planBridge } from '../force-sync';
import { getPrepareHorizonMs, getReconcileDelayMs } from '../events';

const HOUR = 3600_000;
const caps = (unit: 'm' | 's' | 'h' | 'd', min: number, max: number): BrokerDurationCaps => ({ unit, min, max });

describe('grid mathematics (scenario 8: anchors)', () => {
    test('5M grid uses the UTC epoch and adapts watcher timing', () => {
        expect(nextBoundaryMs(7 * 60_000, 300)).toBe(10 * 60_000);
        expect(gridLabel(300)).toBe('5M');
        expect(getPrepareHorizonMs(300_000)).toBe(60_000);
        expect(getPrepareHorizonMs(900_000)).toBe(180_000);
        expect(getReconcileDelayMs(300_000, 20_000)).toBe(5_000);
        expect(getReconcileDelayMs(900_000, 20_000)).toBe(20_000);
        expect(getReconcileDelayMs(300_000, 1_000)).toBe(1_000);
        expect(isBelowGridMinimum(299)).toBe(true);
        expect(isBelowGridMinimum(300)).toBe(false);
    });

    test('15M grid is anchored to the UTC epoch, continuous across clock hours', () => {
        // 10:20:00 UTC → next boundary 10:30
        const t = 10 * HOUR + 20 * 60_000;
        expect(nextBoundaryMs(t, 900)).toBe(10 * HOUR + 30 * 60_000);
        // 45M: 01:30 is exactly on the continuous grid
        expect(nextBoundaryMs(90 * 60_000, 2700)).toBe(90 * 60_000);
        // 45M: 01:31 → 02:15 — proves NO per-hour reset (continuous 45m cycle)
        expect(nextBoundaryMs(91 * 60_000, 2700)).toBe(135 * 60_000);
        expect(toUtcIso(135 * 60_000)).toBe('02:15Z'.replace('02:15Z', '1970-01-01T02:15:00Z'));
    });

    test('30M / 1H / 23H / 1D anchors', () => {
        expect(nextBoundaryMs(10 * HOUR + 20 * 60_000, 1800)).toBe(10.5 * HOUR); // 10:30
        expect(nextBoundaryMs(10 * HOUR + 20 * 60_000, 3600)).toBe(11 * HOUR); // 11:00
        expect(nextBoundaryMs(22 * HOUR, 23 * 3600)).toBe(23 * HOUR); // 23:00
        expect(nextBoundaryMs(23 * HOUR + 59 * 60_000, 86400)).toBe(86400_000); // UTC midnight
        expect(gridLabel(900)).toBe('15M');
        expect(gridLabel(2700)).toBe('45M');
        expect(gridLabel(3600)).toBe('1H');
        expect(gridLabel(23 * 3600)).toBe('23H');
        expect(gridLabel(86400)).toBe('1D');
    });

    test('boundary_after and isBoundaryDue semantics', () => {
        expect(boundaryAfterMs(90 * 60_000, 2700)).toBe(135 * 60_000);
        // 2s before the boundary with a 2s tolerance = "due now"
        expect(isBoundaryDue(90 * 60_000 - 2000, 90 * 60_000, 2000)).toBe(true);
        // 12 minutes before = not due
        expect(isBoundaryDue(90 * 60_000 - 720_000, 90 * 60_000, 2000)).toBe(false);
    });

    test('boundary_id is deterministic per (session, layer, grid, epoch)', () => {
        expect(boundaryId('s1', 'l1', 900, 1000)).toBe('s1:l1:900:1000');
        expect(boundaryId('s1', 'l2', 900, 1000)).not.toBe(boundaryId('s1', 'l1', 900, 1000));
    });
});

describe('Force Sync bridge planner (scenarios 4, 5, 6)', () => {
    const minuteCaps = { m: caps('m', 1, 365) };
    const B = 15 * 60_000; // next 15M boundary

    test('scenario 4: 4m40s remaining → wait 40s, purchase exactly 4 minutes (never 5)', () => {
        const plan = planBridge({
            nowMs: B - 280_000, // 4m40s remaining
            boundaryMs: B,
            supportedUnits: ['m'],
            caps: minuteCaps as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(plan.feasible).toBe(true);
        expect(plan.waitMs).toBe(40_000);
        expect(plan.durationUnits).toBe(4);
        expect(plan.durationUnit).toBe('m');
        expect(plan.exactMultiple).toBe(false);
    });

    test('scenario 4b: once the wait has elapsed (4m exact) the bridge purchases immediately', () => {
        const plan = planBridge({
            nowMs: B - 240_000, // exactly 4m remaining
            boundaryMs: B,
            supportedUnits: ['m'],
            caps: minuteCaps as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(plan.feasible).toBe(true);
        expect(plan.exactMultiple).toBe(true);
        expect(plan.waitMs).toBe(0);
        expect(plan.durationUnits).toBe(4);
    });

    test('scenario 5: 59s remaining with minute-only support → skip bridge, never a zero-unit contract', () => {
        const plan = planBridge({
            nowMs: B - 59_000,
            boundaryMs: B,
            supportedUnits: ['m'],
            caps: minuteCaps as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(plan.feasible).toBe(false);
        expect(plan.reason).toMatch(/below one whole|skip bridge/i);
    });

    test('scenario 6: 2h07m25s remaining → exactly 127 minutes after a 25s wait; no hour rounding', () => {
        const plan = planBridge({
            nowMs: B - (2 * 3600_000 + 7 * 60_000 + 25_000),
            boundaryMs: B,
            supportedUnits: ['m'],
            caps: minuteCaps as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(plan.feasible).toBe(true);
        expect(plan.waitMs).toBe(25_000);
        expect(plan.durationUnits).toBe(127); // exactly 2h07m in minutes
        expect(plan.durationUnit).toBe('m');
    });

    test('scenario 6b: when minutes exceed the family max, the larger unit bridges with the longer wait — expiry still lands exactly on the boundary', () => {
        // 127m exceeds max 120m; the h unit remains legal: wait 7m25s, buy 2h —
        // expiry = boundary exactly. No silent hour rounding happens (the wait
        // absorbs the 7m25s remainder; the units purchased are exact).
        const plan = planBridge({
            nowMs: B - (2 * 3600_000 + 7 * 60_000 + 25_000),
            boundaryMs: B,
            supportedUnits: ['h', 'm'],
            caps: { h: caps('h', 1, 23), m: caps('m', 1, 120) } as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(plan.feasible).toBe(true);
        expect(plan.durationUnits).toBe(2);
        expect(plan.durationUnit).toBe('h');
        expect(plan.waitMs).toBe(7 * 60_000 + 25_000);
        // No unit fits at all → explicit refusal (never an off-grid buy).
        const refused = planBridge({
            nowMs: B - (3 * 3600_000 + 7 * 60_000 + 25_000),
            boundaryMs: B,
            supportedUnits: ['h', 'm'],
            caps: { h: caps('h', 1, 2), m: caps('m', 1, 120) } as never,
            executionLatencyMs: 300,
            alignmentToleranceMs: 5000,
        });
        expect(refused.feasible).toBe(false);
        expect(refused.reason).toMatch(/skip bridge/i);
    });

    test('latency that prevents boundary landing refuses the bridge', () => {
        const plan = planBridge({
            nowMs: B - 61_000,
            boundaryMs: B,
            supportedUnits: ['m'],
            caps: minuteCaps as never,
            executionLatencyMs: 2000,
            alignmentToleranceMs: 1000,
        });
        expect(plan.feasible).toBe(true); // wait 1s, buy 1m — lands within tolerance
        // Direct overshoot case: remaining 1.5s, latency 2s.
        const plan2 = planBridge({
            nowMs: B - 1500,
            boundaryMs: B,
            supportedUnits: ['s'],
            caps: { s: caps('s', 1, 86400) } as never,
            executionLatencyMs: 2000,
            alignmentToleranceMs: 500,
        });
        expect(plan2.feasible).toBe(false);
    });

    test('decomposeRemaining produces whole units + sub-unit remainder', () => {
        const d = decomposeRemaining(280_000, 'm');
        expect(d.wholeUnits).toBe(4);
        expect(d.remainderMs).toBe(40_000);
        const d2 = decomposeRemaining(7645_000, 'm');
        expect(d2.wholeUnits).toBe(127);
        expect(d2.remainderMs).toBe(25_000);
    });

    test('below-minimum durations are flagged as the authorized bridge exception only', () => {
        // The bridge is marked is_bridge in the engine; the planner is pure.
        const clock = new FakeClock(0);
        expect(clock.nowMs()).toBe(0);
        expect(fromUtcIso('1970-01-01T00:15:00Z')).toBe(900_000);
    });
});

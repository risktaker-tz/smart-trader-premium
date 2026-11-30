/**
 * Range Trader — Force Sync bridge planner (MASTER BRIEF §4).
 *
 * One-time shortened opening contract that lands the member on the next grid
 * boundary, after which full-grid duration resumes. Owner-approved minute
 * rounding policy: for `remaining = k whole units + s` sub-unit remainder,
 * WAIT the `s` remainder, then propose/purchase exactly `k` whole units —
 * never round up (4m40s → wait 40s → 4-minute contract, not 5), never round
 * a mixed duration (2h07m25s → exactly 2h07m by waiting 25s; 127m encoded in
 * minutes only if the broker confirms that duration is supported).
 *
 * The bridge is the ONLY authorized below-15-minute cloud exception and is
 * flagged `is_bridge` so audits and limits can distinguish it.
 */

import { DurationUnit, UNIT_MS } from './types';
import { decomposeRemaining, RemainingDecomposition } from './clock';

export interface BrokerDurationCaps {
    /** Minimum whole-unit duration the broker accepts for this family. */
    min: number;
    /** Maximum whole-unit duration the broker accepts for this family. */
    max: number;
    unit: DurationUnit;
    ranges?: Array<{ min: number; max: number }>;
}

export const supportsDuration = (caps: BrokerDurationCaps | undefined, value: number): boolean =>
    !!caps && (caps.ranges ?? [caps]).some(range => value >= range.min && value <= range.max);

export interface BridgePlanInput {
    preferImmediate?: boolean;
    /** Broker/server-aligned epoch ms at planning time. */
    nowMs: number;
    /** Target grid boundary epoch ms. */
    boundaryMs: number;
    /** Which duration unit the selected contract family supports. */
    supportedUnits: DurationUnit[];
    /** Verified caps per unit for the (symbol, family, account) combination. */
    caps: Partial<Record<DurationUnit, BrokerDurationCaps>>;
    /** Measured quote+network+broker processing latency budget (ms). */
    executionLatencyMs: number;
    /** Documented alignment tolerance (ms) — bridge must land within it. */
    alignmentToleranceMs: number;
}

export interface BridgePlan {
    feasible: boolean;
    reason: string;
    /** Wait this long (ms) before submitting, so expiry lands on the boundary. */
    waitMs: number;
    /** Whole units to purchase after the wait. */
    durationUnits: number;
    durationUnit: DurationUnit;
    /** Expected expiry the broker should confirm (≈ boundary). */
    targetBoundaryMs: number;
    isBridge: true;
    /** true when remaining was an exact whole-unit multiple (no wait needed). */
    exactMultiple: boolean;
}

const SKIP = (reason: string): BridgePlan => ({
    feasible: false,
    reason,
    waitMs: 0,
    durationUnits: 0,
    durationUnit: 'm',
    targetBoundaryMs: 0,
    isBridge: true,
    exactMultiple: false,
});

/**
 * Compute the one-time bridge plan. Pure function — the engine re-computes it
 * immediately before purchase (§4: "Recalculate immediately before purchase;
 * don't trust the earlier countdown if execution was delayed").
 */
export const planBridge = (input: BridgePlanInput): BridgePlan => {
    const { nowMs, boundaryMs, supportedUnits, caps, executionLatencyMs, alignmentToleranceMs } = input;
    const remainingMs = boundaryMs - nowMs;

    if (remainingMs <= 0) {
        return SKIP('Boundary already reached — no bridge needed; wait for the next full boundary.');
    }
    if (supportedUnits.length === 0) {
        return SKIP('Contract family reports no supported duration units.');
    }

    if (input.preferImmediate) {
        const candidates = [...supportedUnits]
            .sort((left, right) => UNIT_MS[left] - UNIT_MS[right]);
        for (const unit of candidates) {
            const duration = Math.round((remainingMs - executionLatencyMs) / UNIT_MS[unit]);
            if (!supportsDuration(caps[unit], duration)) continue;
            const drift = Math.abs(duration * UNIT_MS[unit] + executionLatencyMs - remainingMs);
            if (drift <= alignmentToleranceMs) {
                return {
                    feasible: true, reason: 'Broker duration fits the target boundary within alignment tolerance.',
                    waitMs: 0, durationUnits: duration, durationUnit: unit,
                    targetBoundaryMs: boundaryMs, isBridge: true, exactMultiple: remainingMs % UNIT_MS[unit] === 0,
                };
            }
        }
        const legal = candidates.map(unit => planBridge({ ...input, preferImmediate: false, supportedUnits: [unit] }))
            .filter(plan => plan.feasible)
            .sort((left, right) => left.waitMs - right.waitMs);
        return legal[0] ?? SKIP('No supported duration can align with the requested boundary.');
    }

    // Prefer the largest unit that can encode the remainder exactly, with the
    // wait absorbing sub-unit leftover seconds (owner-approved policy).
    for (const unit of supportedUnits) {
        const capsForUnit = caps[unit];
        if (!capsForUnit) continue;
        const decomposition: RemainingDecomposition = decomposeRemaining(remainingMs, unit);

        if (decomposition.wholeUnits === 0) {
            // Remaining is smaller than one unit (e.g. 47s with minute units).
            // If precise sub-unit durations are supported (seconds), a seconds
            // bridge may be legal; otherwise skip — never a zero-unit contract.
            if (unit === 'm' && supportedUnits.includes('s')) continue;
            return SKIP(
                `Remaining ${(remainingMs / 1000).toFixed(1)}s is below one whole ${unit} unit and no supported ` +
                    'finer duration can bridge it — skip bridge, wait for the next full grid boundary.'
            );
        }

        if (!supportsDuration(capsForUnit, decomposition.wholeUnits)) continue;

        const exactMultiple = decomposition.remainderMs === 0;
        const waitMs = exactMultiple ? 0 : decomposition.remainderMs;

        // The bridge expiry must land within the documented tolerance of the
        // boundary AFTER accounting for execution latency. If waiting the
        // remainder plus latency overshoots the boundary, refuse rather than
        // buy off-grid.
        if (waitMs + executionLatencyMs > remainingMs + alignmentToleranceMs) {
            return SKIP(
                `Execution latency (${executionLatencyMs}ms) prevents landing the bridge within the ` +
                    `${alignmentToleranceMs}ms alignment tolerance — refuse bridge, wait for the next full boundary.`
            );
        }

        return {
            feasible: true,
            reason: exactMultiple
                ? `Remaining is an exact multiple of ${unit} — purchase immediately.`
                : `Wait ${Math.round(waitMs / 1000)}s, then purchase exactly ${decomposition.wholeUnits} ${unit} ` +
                  `so expiry lands on the next grid boundary (owner-approved rounding policy).`,
            waitMs,
            durationUnits: decomposition.wholeUnits,
            durationUnit: unit,
            targetBoundaryMs: boundaryMs,
            isBridge: true,
            exactMultiple,
        };
    }

    return SKIP(
        'No supported duration unit can encode the remaining time within broker min/max caps — ' +
            'skip bridge, wait for the next full grid boundary.'
    );
};

/**
 * Bridge contracts shorter than 15 minutes are an authorized Range Trader
 * cloud-managed exception for the one-time Force Sync initial leg only.
 */
export const BRIDGE_MIN_FREE_SECONDS = 15 * 60;

export const isBelowGridMinimum = (durationSeconds: number): boolean =>
    durationSeconds > 0 && durationSeconds < BRIDGE_MIN_FREE_SECONDS;


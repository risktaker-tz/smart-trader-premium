/**
 * Range Trader — clock and grid mathematics.
 *
 * Grid anchor policy (MASTER BRIEF §4): the grid is anchored to the UTC epoch
 * (1970-01-01T00:00:00Z). A 45M grid is a continuous 45-minute cycle
 * (00:00 → 00:45 → 01:30 UTC …), not a per-hour reset. 1D boundaries are UTC
 * midnight. All decisions and persistence are UTC; only display converts to
 * local time. Reconciliation with Deriv's `time` endpoint is done by the
 * caller via measured offsets, never by an invented constant.
 */

import { DurationUnit, UNIT_MS } from './types';

export interface Clock {
    /** Current broker/server-aligned epoch ms. */
    nowMs(): number;
    /** Monotonic timestamp for measuring in-process durations. */
    monotonicMs(): number;
    sleep(ms: number): Promise<void>;
}

export class SystemClock implements Clock {
    constructor(private readonly offsetMs = 0) {}
    nowMs(): number {
        return Date.now() + this.offsetMs;
    }
    monotonicMs(): number {
        return performance.now();
    }
    sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}

/** Deterministic clock for tests and simulated runs. */
export class FakeClock implements Clock {
    private current: number;
    private readonly monotonicStart = 1_000_000;
    private monotonicCounter = 0;
    constructor(startEpochMs: number) {
        this.current = startEpochMs;
    }
    nowMs(): number {
        return this.current;
    }
    monotonicMs(): number {
        this.monotonicCounter += 1;
        return this.monotonicStart + this.monotonicCounter;
    }
    advance(ms: number): void {
        this.current += ms;
    }
    setTo(epochMs: number): void {
        this.current = epochMs;
    }
    async sleep(ms: number): Promise<void> {
        this.current += ms;
    }
}

export const EPOCH_ANCHOR_MS = 0; // 1970-01-01T00:00:00Z

/**
 * The next grid boundary at or after `tMs`:
 * `next_boundary(t) = anchor + ceil((t - anchor)/g) * g`.
 * A start arriving when a boundary is "currently due" is decided by
 * `isBoundaryDue` (verified broker clock offset + latency tolerance), never
 * by an invented constant inside the math.
 */
export const nextBoundaryMs = (tMs: number, gridSeconds: number): number => {
    const g = gridSeconds * 1000;
    if (g <= 0) throw new Error('grid_seconds must be positive');
    const elapsed = tMs - EPOCH_ANCHOR_MS;
    const k = Math.ceil(elapsed / g);
    return EPOCH_ANCHOR_MS + k * g;
};

/** True when `tMs` is on/within tolerance of `boundaryMs` — "due now". */
export const isBoundaryDue = (tMs: number, boundaryMs: number, onBoundaryToleranceMs: number): boolean =>
    tMs >= boundaryMs || boundaryMs - tMs <= onBoundaryToleranceMs;

/**
 * Boundary strictly AFTER t (used when a boundary has been consumed). For
 * scheduling the follow-up entry after a confirmed settlement.
 */
export const boundaryAfterMs = (tMs: number, gridSeconds: number): number => {
    const g = gridSeconds * 1000;
    const elapsed = tMs - EPOCH_ANCHOR_MS;
    const k = Math.floor(elapsed / g) + 1;
    return EPOCH_ANCHOR_MS + k * g;
};

/** `boundary_id = (session, layer, grid, aligned_epoch)` — idempotency key. */
export const boundaryId = (
    sessionId: string,
    layerId: string,
    gridSeconds: number,
    boundaryEpochMs: number
): string => `${sessionId}:${layerId}:${gridSeconds}:${boundaryEpochMs}`;

/** UTC ISO of a boundary for display/persistence. */
export const toUtcIso = (epochMs: number): string => new Date(epochMs).toISOString().replace('.000Z', 'Z');

export const fromUtcIso = (iso: string): number => Date.parse(iso);

/** Grid seconds → preset label (15M, 1H, 1D …). */
export const gridLabel = (gridSeconds: number): string => {
    if (gridSeconds % 86400 === 0) return gridSeconds === 86400 ? '1D' : `${gridSeconds / 86400}D`;
    if (gridSeconds % 3600 === 0) {
        const h = gridSeconds / 3600;
        return h === 1 ? '1H' : `${h}H`;
    }
    return `${gridSeconds / 60}M`;
};

export interface RemainingDecomposition {
    /** Whole units remaining (floor). */
    wholeUnits: number;
    /** Sub-unit remainder in ms (the wait before buying `wholeUnits`). */
    remainderMs: number;
    remainingMs: number;
}

/** Decompose remaining time into whole units + sub-unit remainder. */
export const decomposeRemaining = (remainingMs: number, unit: DurationUnit): RemainingDecomposition => {
    const u = UNIT_MS[unit];
    if (remainingMs <= 0) return { wholeUnits: 0, remainderMs: 0, remainingMs: 0 };
    const wholeUnits = Math.floor(remainingMs / u);
    const remainderMs = remainingMs - wholeUnits * u;
    return { wholeUnits, remainderMs, remainingMs };
};

export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

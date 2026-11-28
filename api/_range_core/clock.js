"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.round2 = exports.decomposeRemaining = exports.gridLabel = exports.fromUtcIso = exports.toUtcIso = exports.boundaryId = exports.boundaryAfterMs = exports.isBoundaryDue = exports.nextBoundaryMs = exports.EPOCH_ANCHOR_MS = exports.FakeClock = exports.SystemClock = void 0;
const types_1 = require("./types");
class SystemClock {
    constructor(offsetMs = 0) {
        this.offsetMs = offsetMs;
    }
    nowMs() {
        return Date.now() + this.offsetMs;
    }
    monotonicMs() {
        return performance.now();
    }
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
exports.SystemClock = SystemClock;
/** Deterministic clock for tests and simulated runs. */
class FakeClock {
    constructor(startEpochMs) {
        this.monotonicStart = 1000000;
        this.monotonicCounter = 0;
        this.current = startEpochMs;
    }
    nowMs() {
        return this.current;
    }
    monotonicMs() {
        this.monotonicCounter += 1;
        return this.monotonicStart + this.monotonicCounter;
    }
    advance(ms) {
        this.current += ms;
    }
    setTo(epochMs) {
        this.current = epochMs;
    }
    async sleep(ms) {
        this.current += ms;
    }
}
exports.FakeClock = FakeClock;
exports.EPOCH_ANCHOR_MS = 0; // 1970-01-01T00:00:00Z
/**
 * The next grid boundary at or after `tMs`:
 * `next_boundary(t) = anchor + ceil((t - anchor)/g) * g`.
 * A start arriving when a boundary is "currently due" is decided by
 * `isBoundaryDue` (verified broker clock offset + latency tolerance), never
 * by an invented constant inside the math.
 */
const nextBoundaryMs = (tMs, gridSeconds) => {
    const g = gridSeconds * 1000;
    if (g <= 0)
        throw new Error('grid_seconds must be positive');
    const elapsed = tMs - exports.EPOCH_ANCHOR_MS;
    const k = Math.ceil(elapsed / g);
    return exports.EPOCH_ANCHOR_MS + k * g;
};
exports.nextBoundaryMs = nextBoundaryMs;
/** True when `tMs` is on/within tolerance of `boundaryMs` — "due now". */
const isBoundaryDue = (tMs, boundaryMs, onBoundaryToleranceMs) => tMs >= boundaryMs || boundaryMs - tMs <= onBoundaryToleranceMs;
exports.isBoundaryDue = isBoundaryDue;
/**
 * Boundary strictly AFTER t (used when a boundary has been consumed). For
 * scheduling the follow-up entry after a confirmed settlement.
 */
const boundaryAfterMs = (tMs, gridSeconds) => {
    const g = gridSeconds * 1000;
    const elapsed = tMs - exports.EPOCH_ANCHOR_MS;
    const k = Math.floor(elapsed / g) + 1;
    return exports.EPOCH_ANCHOR_MS + k * g;
};
exports.boundaryAfterMs = boundaryAfterMs;
/** `boundary_id = (session, layer, grid, aligned_epoch)` — idempotency key. */
const boundaryId = (sessionId, layerId, gridSeconds, boundaryEpochMs) => `${sessionId}:${layerId}:${gridSeconds}:${boundaryEpochMs}`;
exports.boundaryId = boundaryId;
/** UTC ISO of a boundary for display/persistence. */
const toUtcIso = (epochMs) => new Date(epochMs).toISOString().replace('.000Z', 'Z');
exports.toUtcIso = toUtcIso;
const fromUtcIso = (iso) => Date.parse(iso);
exports.fromUtcIso = fromUtcIso;
/** Grid seconds → preset label (15M, 1H, 1D …). */
const gridLabel = (gridSeconds) => {
    if (gridSeconds % 86400 === 0)
        return gridSeconds === 86400 ? '1D' : `${gridSeconds / 86400}D`;
    if (gridSeconds % 3600 === 0) {
        const h = gridSeconds / 3600;
        return h === 1 ? '1H' : `${h}H`;
    }
    return `${gridSeconds / 60}M`;
};
exports.gridLabel = gridLabel;
/** Decompose remaining time into whole units + sub-unit remainder. */
const decomposeRemaining = (remainingMs, unit) => {
    const u = types_1.UNIT_MS[unit];
    if (remainingMs <= 0)
        return { wholeUnits: 0, remainderMs: 0, remainingMs: 0 };
    const wholeUnits = Math.floor(remainingMs / u);
    const remainderMs = remainingMs - wholeUnits * u;
    return { wholeUnits, remainderMs, remainingMs };
};
exports.decomposeRemaining = decomposeRemaining;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
exports.round2 = round2;

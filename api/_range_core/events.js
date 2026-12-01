"use strict";
/**
 * Range Trader — durable event scheduling.
 *
 * The scheduler model mirrors Cloudflare Durable Objects: ONE armed alarm per
 * coordinator at a time, holding the earliest pending event. Alarms are
 * at-least-once and may be delayed — handlers are idempotent and every
 * handler re-checks freshness before acting (MASTER BRIEF §5).
 *
 * Events carry a `dedupe_key` (`layer:kind:boundary`) so a retried alarm or a
 * duplicate command can never create a second purchase for one boundary.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.rangeWatchLeadMs = exports.PREPARE_HORIZON_MS = exports.makeEvent = exports.buildDedupeKey = exports.EventHeap = void 0;
const clock_1 = require("./clock");
/** Pure min-heap over (due_utc, id). The engine persists the queue in the DB. */
class EventHeap {
    constructor() {
        this.heap = [];
    }
    less(a, b) {
        const ta = Date.parse(a.due_utc);
        const tb = Date.parse(b.due_utc);
        return ta < tb || (ta === tb && a.id < b.id);
    }
    swap(i, j) {
        [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
    }
    bubbleUp(i) {
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.less(this.heap[i], this.heap[parent])) {
                this.swap(i, parent);
                i = parent;
            }
            else
                break;
        }
    }
    sinkDown(i) {
        for (;;) {
            const l = 2 * i + 1;
            const r = 2 * i + 2;
            let smallest = i;
            if (l < this.heap.length && this.less(this.heap[l], this.heap[smallest]))
                smallest = l;
            if (r < this.heap.length && this.less(this.heap[r], this.heap[smallest]))
                smallest = r;
            if (smallest === i)
                break;
            this.swap(i, smallest);
            i = smallest;
        }
    }
    push(event) {
        this.heap.push(event);
        this.bubbleUp(this.heap.length - 1);
    }
    peek() {
        return this.heap.length ? this.heap[0] : null;
    }
    pop() {
        if (!this.heap.length)
            return null;
        const top = this.heap[0];
        const last = this.heap.pop();
        if (this.heap.length) {
            this.heap[0] = last;
            this.sinkDown(0);
        }
        return top;
    }
    get size() {
        return this.heap.length;
    }
    /** Rebuild the heap from persisted pending events (alarm cold start). */
    static fromEvents(events) {
        const h = new EventHeap();
        for (const e of events)
            h.push(e);
        return h;
    }
}
exports.EventHeap = EventHeap;
const buildDedupeKey = (layerId, kind, boundaryEpochMs) => `${layerId}:${kind}:${boundaryEpochMs ?? 'none'}`;
exports.buildDedupeKey = buildDedupeKey;
const makeEvent = (args) => ({
    id: args.id,
    session_id: args.sessionId,
    layer_id: args.layerId,
    kind: args.kind,
    due_utc: (0, clock_1.toUtcIso)(args.dueMs),
    dedupe_key: args.dedupeKey ?? (0, exports.buildDedupeKey)(args.layerId ?? 'session', args.kind, null),
    status: 'pending',
    attempt: 0,
    payload: args.payload ?? null,
    created_at: (0, clock_1.toUtcIso)(args.nowMs),
    updated_at: (0, clock_1.toUtcIso)(args.nowMs),
});
exports.makeEvent = makeEvent;
/** The prepare horizon: at most ~3 minutes before an entry/expiry — OPTIONAL. */
exports.PREPARE_HORIZON_MS = 3 * 60 * 1000;
/** Use a shorter lead time for short entry grids or contract durations. */
const rangeWatchLeadMs = (intervalSeconds) => Math.min(exports.PREPARE_HORIZON_MS, Math.max(60000, Math.floor(intervalSeconds / 300) * 60000));
exports.rangeWatchLeadMs = rangeWatchLeadMs;

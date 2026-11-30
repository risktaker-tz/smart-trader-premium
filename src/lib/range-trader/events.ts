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

import { RangeEvent, RangeEventKind } from './types';
import { toUtcIso } from './clock';

export interface EventQueueSnapshot {
    events: RangeEvent[];
}

/** Pure min-heap over (due_utc, id). The engine persists the queue in the DB. */
export class EventHeap {
    private heap: RangeEvent[] = [];

    private less(a: RangeEvent, b: RangeEvent): boolean {
        const ta = Date.parse(a.due_utc);
        const tb = Date.parse(b.due_utc);
        return ta < tb || (ta === tb && a.id < b.id);
    }

    private swap(i: number, j: number): void {
        [this.heap[i], this.heap[j]] = [this.heap[j], this.heap[i]];
    }

    private bubbleUp(i: number): void {
        while (i > 0) {
            const parent = (i - 1) >> 1;
            if (this.less(this.heap[i], this.heap[parent])) {
                this.swap(i, parent);
                i = parent;
            } else break;
        }
    }

    private sinkDown(i: number): void {
        for (;;) {
            const l = 2 * i + 1;
            const r = 2 * i + 2;
            let smallest = i;
            if (l < this.heap.length && this.less(this.heap[l], this.heap[smallest])) smallest = l;
            if (r < this.heap.length && this.less(this.heap[r], this.heap[smallest])) smallest = r;
            if (smallest === i) break;
            this.swap(i, smallest);
            i = smallest;
        }
    }

    push(event: RangeEvent): void {
        this.heap.push(event);
        this.bubbleUp(this.heap.length - 1);
    }

    peek(): RangeEvent | null {
        return this.heap.length ? this.heap[0] : null;
    }

    pop(): RangeEvent | null {
        if (!this.heap.length) return null;
        const top = this.heap[0];
        const last = this.heap.pop()!;
        if (this.heap.length) {
            this.heap[0] = last;
            this.sinkDown(0);
        }
        return top;
    }

    get size(): number {
        return this.heap.length;
    }

    /** Rebuild the heap from persisted pending events (alarm cold start). */
    static fromEvents(events: RangeEvent[]): EventHeap {
        const h = new EventHeap();
        for (const e of events) h.push(e);
        return h;
    }
}

export const buildDedupeKey = (
    layerId: string,
    kind: RangeEventKind,
    boundaryEpochMs: number | null
): string => `${layerId}:${kind}:${boundaryEpochMs ?? 'none'}`;

export const makeEvent = (args: {
    id: string;
    sessionId: string;
    layerId: string | null;
    kind: RangeEventKind;
    dueMs: number;
    dedupeKey?: string;
    payload?: Record<string, unknown>;
    nowMs: number;
}): RangeEvent => ({
    id: args.id,
    session_id: args.sessionId,
    layer_id: args.layerId,
    kind: args.kind,
    due_utc: toUtcIso(args.dueMs),
    dedupe_key: args.dedupeKey ?? buildDedupeKey(args.layerId ?? 'session', args.kind, null),
    status: 'pending',
    attempt: 0,
    payload: args.payload ?? null,
    created_at: toUtcIso(args.nowMs),
    updated_at: toUtcIso(args.nowMs),
});

export const PREPARE_HORIZON_MS = 3 * 60_000;

/** Schedule optional preparation near the event, with the existing three-minute cap. */
export const getPrepareHorizonMs = (intervalMs: number): number =>
    Math.min(PREPARE_HORIZON_MS, Math.max(1_000, Math.floor(intervalMs / 5)));

/** Short contracts reconcile sooner; retain the configured delay for 15M and above. */
export const getReconcileDelayMs = (intervalMs: number, configuredMs: number): number =>
    intervalMs >= 15 * 60_000
        ? configuredMs
        : Math.min(configuredMs, Math.max(2_000, Math.floor(intervalMs / 60)));

/**
 * Global governed socket-operation scheduler (stabilization P1/P2).
 *
 * ONE serialization point for EVERY WebSocket request this feature family
 * issues — runtime history/subscribe warm-ups AND standalone manager
 * operations — so no combination of layers can burst the connection.
 *
 * Chaos backoff (P2): every socket close reported inside a 30 s window
 * doubles the effective spacing (capped ×8). Dispatching an op after 45 s
 * without a close resets to the production base spacing. This breaks
 * close→refetch→close loops deterministically without touching logic.
 *
 * Lanes: `priority` ops (runtime warm-up) always drain first and are never
 * blocked by the standalone reconnect hold; standalone ops queue behind
 * them while the hold is armed.
 */

/** Production minimum spacing between governed socket operations. */
export const SOCKET_OP_SPACING_MS = 250;

const CHAOS_WINDOW_MS = 30_000;
const CHAOS_RESET_QUIET_MS = 45_000;
const MAX_CHAOS_FACTOR = 8;

type Lane = 'priority' | 'standalone';

interface QueuedOp {
    run: () => void;
    lane: Lane;
}

export class SocketOpScheduler {
    private readonly queue: QueuedOp[] = [];
    private running = false;
    private standaloneHold = false;
    private chaosFactor = 1;
    private lastCloseAt = 0;
    private closeTimes: number[] = [];
    private baseSpacingMs: number;
    private releaseTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(baseSpacingMs: number = SOCKET_OP_SPACING_MS) {
        this.baseSpacingMs = baseSpacingMs;
    }

    /** Test-harness override ONLY — production always constructs at the constant. */
    configureBaseSpacingForTests(ms: number): void {
        this.baseSpacingMs = ms;
    }

    /** Socket closed — escalate spacing (double-reports within 50 ms deduped). */
    noteSocketClose(now = Date.now()): void {
        if (now - this.lastCloseAt < 50) return;
        this.lastCloseAt = now;
        this.closeTimes.push(now);
        while (this.closeTimes.length && now - this.closeTimes[0] > CHAOS_WINDOW_MS) this.closeTimes.shift();
        const count = this.closeTimes.length;
        this.chaosFactor = Math.min(MAX_CHAOS_FACTOR, Math.pow(2, Math.max(0, count - 1)));
    }

    /** Current effective spacing including the chaos multiplier. */
    effectiveSpacing(): number {
        return this.baseSpacingMs * this.chaosMultiplier();
    }

    /** Chaos multiplier only (1 = calm). */
    chaosMultiplier(): number {
        if (Date.now() - this.lastCloseAt > CHAOS_RESET_QUIET_MS) this.chaosFactor = 1;
        return this.chaosFactor;
    }

    chaosFactorNow(): number {
        return this.chaosFactor;
    }

    setStandaloneHold(hold: boolean): void {
        this.standaloneHold = hold;
        if (!hold) this.drain();
    }

    enqueueStandalone(operation: () => void): void {
        this.queue.push({ run: operation, lane: 'standalone' });
        this.drain();
    }

    enqueuePriority<T>(operation: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            const wrapped = () => {
                operation().then(resolve, reject);
            };
            this.queue.push({ run: wrapped, lane: 'priority' });
            this.drain();
        });
    }

    pendingCount(): number {
        return this.queue.length;
    }

    private drain(): void {
        if (this.running) return;
        const nextIndex = this.pickNext();
        if (nextIndex < 0) return;
        const [op] = this.queue.splice(nextIndex, 1);
        this.running = true;
        try {
            op.run();
        } catch {
            /* a failed op must never break the scheduler */
        }
        if (this.releaseTimer) clearTimeout(this.releaseTimer);
        this.releaseTimer = setTimeout(() => {
            this.releaseTimer = null;
            this.running = false;
            this.drain();
        }, this.effectiveSpacing());
    }

    /** Test-harness ONLY: full state wipe between suites (timers included). */
    resetForTests(): void {
        this.queue.length = 0;
        this.running = false;
        this.standaloneHold = false;
        this.chaosFactor = 1;
        this.lastCloseAt = 0;
        this.closeTimes.length = 0;
        if (this.releaseTimer) {
            clearTimeout(this.releaseTimer);
            this.releaseTimer = null;
        }
    }

    private pickNext(): number {
        if (this.standaloneHold) {
            return this.queue.findIndex(op => op.lane === 'priority');
        }
        for (let index = 0; index < this.queue.length; index += 1) {
            if (this.queue[index].lane === 'priority') return index;
        }
        return this.queue.length ? 0 : -1;
    }
}

/** The application-wide instance every governed consumer shares. */
export const globalSocketScheduler = new SocketOpScheduler(SOCKET_OP_SPACING_MS);

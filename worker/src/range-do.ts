import rangeHandler from '../../api/_premium_handlers/range.js';
import type { Env } from './index';

export class RangeCoordinator {
    private static readonly BASE_BACKOFF_MS = 60_000;
    private static readonly MAX_BACKOFF_MS = 300_000;
    private static readonly BACKOFF_KEY = 'runFailureAttempts';

    private tail: Promise<unknown> = Promise.resolve();
    private preparation?: AbortController;

    constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.tail.then(work);
        this.tail = run.catch(() => undefined);
        return run;
    }

    private async arm(sessionId: string): Promise<void> {
        const dueAt = await rangeHandler.nextRangeEvent(sessionId);
        if (!dueAt) {
            // deleteAlarm is a storage WRITE: on the Workers free tier the
            // cron sweep re-arms draining sessions every five minutes, and an
            // unconditional delete burns the daily rows-written quota on
            // no-op arms. Only pay for it when an alarm is actually set.
            if (await this.state.storage.getAlarm() !== null) {
                await this.state.storage.deleteAlarm();
            }
            return;
        }

        // Quota discipline: the sweep re-arms the SAME session repeatedly, so
        // rewrite the pointer only when it actually changes.
        if (await this.state.storage.get<string>('sessionId') !== sessionId) {
            await this.state.storage.put('sessionId', sessionId);
        }
        const alarmAt = Math.max(Date.parse(dueAt), Date.now());
        // storage.getAlarm() returns a Date (or null); comparing it against a
        // raw number is always unequal, which made every arm rewrite the
        // alarm — the single largest source of free-tier rows written.
        const current = await this.state.storage.getAlarm();
        const currentMs = current instanceof Date ? current.getTime() :
            (typeof current === 'number' ? current : null);
        if (currentMs !== alarmAt) {
            await this.state.storage.setAlarm(alarmAt);
        }
    }

    async fetch(request: Request): Promise<Response> {
        const match = /^\/range\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\/rescue)?$/i.exec(new URL(request.url).pathname);
        if (request.method !== 'POST' || !match) return Response.json({ error: 'Unknown coordinator route' }, { status: 404 });
        if (this.env.RANGE_COORDINATOR_ENABLED !== 'true') return Response.json({ error: 'Range execution is paused' }, { status: 503 });

        const rescue = match[2] === '/rescue';
        if (rescue && this.preparation) return Response.json({ armed: true, active: true });
        if (!rescue) this.preparation?.abort();
        await this.enqueue(() => this.arm(match[1]));
        return Response.json({ armed: true });
    }

    async alarm(): Promise<void> {
        return this.enqueue(async () => {
            if (this.env.RANGE_COORDINATOR_ENABLED !== 'true') return;
            const sessionId = await this.state.storage.get<string>('sessionId');
            if (!sessionId) return;
            const preparation = new AbortController();
            this.preparation = preparation;
            try {
                const ran = await rangeHandler.runRangeEvents(sessionId, preparation.signal);
                // A completed run reset any failure streak; policy suspensions
                // return false and keep the cron sweep as their backstop.
                await this.state.storage.delete(RangeCoordinator.BACKOFF_KEY);
                if (ran) await this.arm(sessionId);
            } catch (error) {
                // A transient failure (database, broker socket) consumed this
                // alarm: re-arm with bounded backoff, capped at the next
                // pending event's due time, so durable work is not stranded
                // until the cron sweep. Never tight-loop a persistently
                // failing runner — the delay grows to the cron cadence.
                try {
                    const attempts = ((await this.state.storage.get<number>(RangeCoordinator.BACKOFF_KEY)) ?? 0) + 1;
                    await this.state.storage.put(RangeCoordinator.BACKOFF_KEY, attempts);
                    const backoffAt = Date.now() + Math.min(
                        RangeCoordinator.BASE_BACKOFF_MS * attempts,
                        RangeCoordinator.MAX_BACKOFF_MS
                    );
                    const dueRaw = await rangeHandler.nextRangeEvent(sessionId).catch(() => null);
                    const dueAt = dueRaw ? Math.max(Date.parse(dueRaw), Date.now()) : null;
                    const alarmAt = dueAt !== null ? Math.min(backoffAt, dueAt) : backoffAt;
                    if (await this.state.storage.getAlarm() !== alarmAt) {
                        await this.state.storage.setAlarm(alarmAt);
                    }
                    console.error('Range coordinator run failed; re-armed with backoff', String((error as Error)?.message || error));
                } catch {
                    console.error('Range coordinator run failed; backoff re-arm unavailable');
                }
            } finally {
                this.preparation = undefined;
            }
        });
    }
}

import rangeHandler from '../../api/_premium_handlers/range.js';
import type { Env } from './index';

export class RangeCoordinator {
    private tail: Promise<unknown> = Promise.resolve();

    constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

    private enqueue<T>(work: () => Promise<T>): Promise<T> {
        const run = this.tail.then(work);
        this.tail = run.catch(() => undefined);
        return run;
    }

    private async arm(sessionId: string): Promise<void> {
        const dueAt = await rangeHandler.nextRangeEvent(sessionId);
        if (!dueAt) {
            await this.state.storage.deleteAlarm();
            return;
        }

        await this.state.storage.put('sessionId', sessionId);
        await this.state.storage.setAlarm(Math.max(Date.parse(dueAt), Date.now()));
    }

    async fetch(request: Request): Promise<Response> {
        const match = /^\/range\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(new URL(request.url).pathname);
        if (request.method !== 'POST' || !match) return Response.json({ error: 'Unknown coordinator route' }, { status: 404 });
        if (this.env.RANGE_COORDINATOR_ENABLED !== 'true') return Response.json({ error: 'Range execution is paused' }, { status: 503 });

        await this.enqueue(() => this.arm(match[1]));
        return Response.json({ armed: true });
    }

    async alarm(): Promise<void> {
        return this.enqueue(async () => {
            if (this.env.RANGE_COORDINATOR_ENABLED !== 'true') return;
            const sessionId = await this.state.storage.get<string>('sessionId');
            if (!sessionId) return;
            if (await rangeHandler.runRangeEvents(sessionId)) await this.arm(sessionId);
        });
    }
}

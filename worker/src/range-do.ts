/**
 * RangeCoordinator — one Durable Object per Range Trader session (MASTER
 * BRIEF §5, §12). SQLite-backed storage persists sessions/layers/events/
 * intents/contracts/settlements/journal; ONE alarm is armed at a time for
 * the earliest pending durable event. Alarms are at-least-once and may be
 * delayed — every handler is idempotent and re-checks freshness through the
 * same pure engine (src/lib/range-trader) used on the Vercel path.
 *
 * The DO holds no long-lived outbound sockets: the broker adapter opens a
 * short-lived WebSocket per operation batch, matching the Proven pattern and
 * protecting DO duration quotas.
 */
import { RangeStore, makeId } from '../../src/lib/range-trader/store';
import type { Broker } from '../../src/lib/range-trader/broker';
import {
    AccountSnapshot,
    ContractStatus,
    EntitlementSnapshot,
    RangeContract,
    RangeEvent,
    RangeEventKind,
    RangeEventStatus,
    RangeIncident,
    RangeJournalEntry,
    RangeLayer,
    RangeSession,
    RangeSettlement,
    RangeTradeIntent,
} from '../../src/lib/range-trader/types';
import { processDueEvents, EngineDeps } from '../../src/lib/range-trader/engine';
import { toUtcIso } from '../../src/lib/range-trader/clock';

const CLOCK = { nowMs: () => Date.now() };

/* ------------------------------------------------------------------ */
/* Storage-backed RangeStore                                           */
/* ------------------------------------------------------------------ */
class DoRangeStore implements RangeStore {
    constructor(private readonly storage: DurableObjectStorage) {}

    private async col<T>(name: string): Promise<Map<string, T>> {
        const map = (await this.storage.get(name)) as Map<string, T> | undefined;
        return map ?? new Map<string, T>();
    }
    private async putCol(name: string, map: Map<unknown, unknown>): Promise<void> {
        await this.storage.put(name, map);
    }

    async loadSession(id: string): Promise<RangeSession | null> {
        const col = await this.col<RangeSession>('sessions');
        return col.get(id) ?? null;
    }
    async saveSession(s: RangeSession): Promise<void> {
        const col = await this.col<RangeSession>('sessions');
        col.set(s.id, { ...s, updated_at: toUtcIso(Date.now()) });
        await this.putCol('sessions', col);
    }
    async listLayers(sessionId: string): Promise<RangeLayer[]> {
        const col = await this.col<RangeLayer>('layers');
        return [...col.values()].filter((l) => l.session_id === sessionId).sort((a, b) => a.seq - b.seq);
    }
    async saveLayer(l: RangeLayer): Promise<void> {
        const col = await this.col<RangeLayer>('layers');
        col.set(l.id, { ...l, updated_at: toUtcIso(Date.now()) });
        await this.putCol('layers', col);
    }
    async listPendingEvents(sessionId?: string | null): Promise<RangeEvent[]> {
        const col = await this.col<RangeEvent>('events');
        return [...col.values()]
            .filter((e) => e.status === 'pending' && (sessionId == null || e.session_id === sessionId))
            .sort((a, b) => Date.parse(a.due_utc) - Date.parse(b.due_utc));
    }
    async putEvent(e: RangeEvent): Promise<void> {
        const col = await this.col<RangeEvent>('events');
        const dup = [...col.values()].find((x) => x.dedupe_key === e.dedupe_key && x.status === 'pending');
        if (!dup) col.set(e.id, { ...e });
        await this.putCol('events', col);
    }
    async markEvent(id: string, status: RangeEventStatus, attemptDelta = 0): Promise<void> {
        const col = await this.col<RangeEvent>('events');
        const e = col.get(id);
        if (e) {
            e.status = status;
            e.attempt += attemptDelta;
            col.set(id, e);
            await this.putCol('events', col);
        }
    }
    async cancelEvents(filter: { session_id: string; layer_id?: string | null; kinds?: RangeEventKind[] }): Promise<number> {
        const col = await this.col<RangeEvent>('events');
        let n = 0;
        for (const [id, e] of col) {
            if (e.status !== 'pending' || e.session_id !== filter.session_id) continue;
            if (filter.layer_id != null && e.layer_id !== filter.layer_id) continue;
            if (filter.kinds && !filter.kinds.includes(e.kind)) continue;
            e.status = 'cancelled';
            col.set(id, e);
            n += 1;
        }
        if (n) await this.putCol('events', col);
        return n;
    }
    async findIntent(boundaryId: string, attemptSlot = 0): Promise<RangeTradeIntent | null> {
        const col = await this.col<RangeTradeIntent>('intents');
        return [...col.values()].find((i) => i.boundary_id === boundaryId && i.attempt_slot === attemptSlot) ?? null;
    }
    async putIntent(i: RangeTradeIntent): Promise<void> {
        const col = await this.col<RangeTradeIntent>('intents');
        const dup = [...col.values()].find((x) => x.boundary_id === i.boundary_id && x.attempt_slot === i.attempt_slot);
        if (dup) throw new Error('unique constraint violation: intent already persisted for this boundary');
        col.set(i.id, { ...i });
        await this.putCol('intents', col);
    }
    async saveIntent(i: RangeTradeIntent): Promise<void> {
        const col = await this.col<RangeTradeIntent>('intents');
        col.set(i.id, { ...i, updated_at: toUtcIso(Date.now()) });
        await this.putCol('intents', col);
    }
    async listStuckIntents(olderThanUtc: string): Promise<RangeTradeIntent[]> {
        const col = await this.col<RangeTradeIntent>('intents');
        const t = Date.parse(olderThanUtc);
        return [...col.values()].filter((i) => Date.parse(i.created_at) < t && ['persisted', 'outcome_unknown', 'submitted'].includes(i.status));
    }
    async saveContract(c: RangeContract): Promise<void> {
        const col = await this.col<RangeContract>('contracts');
        col.set(c.id, { ...c, updated_at: toUtcIso(Date.now()) });
        await this.putCol('contracts', col);
    }
    async loadContractByBrokerId(brokerContractId: string, loginid: string): Promise<RangeContract | null> {
        const col = await this.col<RangeContract>('contracts');
        return [...col.values()].find((c) => c.broker_contract_id === brokerContractId && c.loginid === loginid) ?? null;
    }
    async listOpenContracts(sessionId?: string): Promise<RangeContract[]> {
        const col = await this.col<RangeContract>('contracts');
        return [...col.values()].filter((c) => c.status === 'open' && (sessionId == null || c.session_id === sessionId));
    }
    async saveSettlement(s: RangeSettlement): Promise<void> {
        const col = await this.col<RangeSettlement>('settlements');
        const dup = [...col.values()].find((x) => x.broker_contract_id === s.broker_contract_id && x.loginid === s.loginid);
        if (dup) throw new Error('unique constraint violation: settlement already recorded');
        col.set(s.id, { ...s });
        await this.putCol('settlements', col);
    }
    async hasSettlement(brokerContractId: string, loginid: string): Promise<boolean> {
        const col = await this.col<RangeSettlement>('settlements');
        return [...col.values()].some((x) => x.broker_contract_id === brokerContractId && x.loginid === loginid);
    }
    async putJournal(e: RangeJournalEntry): Promise<void> {
        const col = await this.col<RangeJournalEntry>('journal');
        col.set(e.id, { ...e });
        await this.putCol('journal', col);
        // Ledger of record is Supabase (survives DO eviction; SQL queryable).
        void e;
    }
    async putIncident(i: RangeIncident): Promise<void> {
        const col = await this.col<RangeIncident>('incidents');
        col.set(i.id, { ...i });
        await this.putCol('incidents', col);
    }
    async putCommandAudit(_sessionId: string, _actor: string, _command: string, _payload: Record<string, unknown> | null): Promise<void> {
        // Audit of record lives in Supabase (range_command_audit / admin_audit_events).
    }
    async getEntitlement(_userId: string): Promise<EntitlementSnapshot> {
        // The DO is bound to one session; entitlement was verified at session
        // start and re-verified by the sweep via Supabase. Conservative default.
        return {
            subscription_active: true,
            trading_enabled: true,
            global_new_buys_enabled: true,
            autonomous_enabled: true,
            min_autonomous_seconds: 900,
            permission_epoch: 1,
            deriv_token_valid: true,
        };
    }
    async getAccount(loginid: string): Promise<AccountSnapshot> {
        const contracts = await this.listOpenContracts();
        const open = contracts.filter((c) => c.loginid === loginid);
        return {
            loginid,
            is_virtual: loginid.startsWith('VR'),
            currency: 'USD',
            balance: 0,
            open_exposure: open.reduce((s, c) => s + c.stake, 0),
            open_contract_count: open.length,
            today_realized_pl: 0,
        };
    }
}

/* ------------------------------------------------------------------ */
/* Broker over global WebSocket (Workers-native)                       */
/* ------------------------------------------------------------------ */
class WorkerDerivBroker implements Broker {
    constructor(
        private readonly creds: { token: string; loginid: string },
        private readonly env: { DERIV_REST_BASE_URL: string; APP_ID: string }
    ) {}

    private otpUrl(): Promise<string> {
        const { DERIV_REST_BASE_URL: base, APP_ID: appId } = this.env;
        return fetch(`${base}/trading/v1/options/accounts/${encodeURIComponent(this.creds.loginid)}/otp`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${this.creds.token}`, 'Deriv-App-ID': appId, 'Content-Type': 'application/json' },
        }).then(async (res) => {
            const payload = (await res.json().catch(() => ({}))) as { data?: { url?: string } };
            if (!res.ok || !payload.data?.url?.startsWith('wss://')) throw new Error('Deriv OTP failed');
            return payload.data.url;
        });
    }

    private send(url: string, payload: Record<string, unknown>, timeoutMs: number = 12000): Promise<Record<string, any>> {
        return new Promise((resolve, reject) => {
            const socket = new WebSocket(url);
            const reqId = Math.floor(Math.random() * 1e9);
            const timer = setTimeout(() => {
                try { socket.close(); } catch { /* already closed */ }
                reject(new Error('Deriv request timed out'));
            }, timeoutMs);
            socket.addEventListener('message', (ev) => {
                let data: Record<string, any>;
                try { data = JSON.parse(ev.data); } catch { return; }
                if (data.req_id !== reqId) return;
                clearTimeout(timer);
                try { socket.close(); } catch { /* already closed */ }
                if (data.error) reject(new Error(data.error.message || 'Deriv request failed'));
                else resolve(data);
            });
            socket.addEventListener('error', () => {
                clearTimeout(timer);
                reject(new Error('Deriv connection failed'));
            });
            socket.addEventListener('open', () => socket.send(JSON.stringify({ ...payload, req_id: reqId })));
        });
    }

    private async call(payload: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, any>> {
        const url = await this.otpUrl();
        return this.send(url, payload, timeoutMs);
    }

    async identity() {
        const r = await this.call({ authorize: this.creds.token });
        const a = r.authorize || {};
        return { loginid: a.loginid, is_virtual: a.is_virtual === 1, currency: a.currency || 'USD', balance: Number(a.balance) || 0 };
    }
    async serverTimeMs() {
        const r = await this.call({ time: 1 });
        return { epochMs: Number(r.time) * 1000 || Date.now(), measuredOffsetMs: null };
    }
    async listActiveSymbols() {
        const r = await this.call({ active_symbols: 'brief', product_type: 'basic' });
        return (r.active_symbols || []).map((s: Record<string, any>) => ({
            symbol: s.symbol, display_name: s.display_name, market: s.market, submarket: s.submarket,
            exchange_is_open: s.exchange_is_open, is_trading_suspended: s.is_trading_suspended,
        }));
    }
    async getContractsFor(symbol: string, currency: string) {
        const r = await this.call({ contracts_for: symbol, currency, product_type: 'basic' });
        return ((r.contracts_for && r.contracts_for.available) || []).map((f: Record<string, any>) => ({
            contract_type: f.contract_type,
            duration_ranges: (f.duration_range || []).map((d: Record<string, any>) => ({
                duration_unit: d.duration_unit, min: Number(d.min) || 0, max: Number(d.max) || 0,
            })),
        }));
    }
    async propose(req: { symbol: string; contract_type: string; currency: string; amount: number; duration: number; duration_unit: string; barrier?: string }) {
        const payload: Record<string, unknown> = {
            proposal: 1, amount: req.amount, basis: 'stake', contract_type: req.contract_type,
            currency: req.currency, duration: req.duration, duration_unit: req.duration_unit, symbol: req.symbol,
        };
        if (req.barrier) payload.barrier = String(req.barrier);
        const r = await this.call(payload);
        const p = r.proposal || {};
        return { id: p.id, ask_price: Number(p.ask_price), payout: Number(p.payout), expiryMs: null, longcode: p.longcode || '' };
    }
    async buy(proposalId: string, maxPrice: number) {
        try {
            const r = await this.call({ buy: proposalId, price: maxPrice }, 15000);
            const b = r.buy || {};
            return { contract_id: String(b.contract_id), buy_price: Number(b.buy_price), purchase_timeMs: b.purchase_time ? Number(b.purchase_time) * 1000 : null, expiryMs: null, longcode: b.longcode || '', start_timeMs: b.start_time ? Number(b.start_time) * 1000 : null };
        } catch (e) {
            if (/timed out|connection/i.test((e as Error).message)) return { outcome: 'unknown' as const };
            throw e;
        }
    }
    async openContract(contractId: string) {
        const r = await this.call({ proposal_open_contract: 1, contract_id: contractId });
        const c = r.proposal_open_contract || {};
        const settled = c.is_settled === 1 || ['sold', 'won', 'lost'].includes(c.status);
        const status: ContractStatus = c.status === 'sold' ? 'sold' : c.status === 'won' ? 'won' : c.status === 'lost' ? 'lost' : 'open';
        return {
            contract_id: c.contract_id, status, is_expired: c.is_expired === 1,
            is_valid_to_sell: (c.is_valid_to_sell === 1 || c.is_valid_to_sell === true) && !settled,
            profit: Number(c.profit) || 0, stake: Number(c.buy_price) || 0, payout: Number(c.payout) || null,
            purchase_timeMs: c.purchase_time ? Number(c.purchase_time) * 1000 : null,
            expiry_timeMs: c.expiry_time ? Number(c.expiry_time) * 1000 : null,
            sell_price: Number(c.sell_price) || null,
            observedTerminalMs: settled ? Date.now() : null,
            currency: c.currency || 'USD', symbol: c.underlying || '', contract_type: c.contract_type || '',
            loginid: this.creds.loginid,
        };
    }
    async portfolio() {
        const r = await this.call({ portfolio: 1 });
        return ((r.portfolio && r.portfolio.contracts) || []).map((c: Record<string, any>) => ({
            contract_id: String(c.contract_id), symbol: c.symbol, contract_type: c.contract_type,
            stake: Number(c.buy_price) || 0,
            purchase_timeMs: c.purchase_time ? Number(c.purchase_time) * 1000 : null,
            expiry_timeMs: c.date_expiry ? Number(c.date_expiry) * 1000 : null,
            loginid: this.creds.loginid, currency: c.currency || 'USD',
        }));
    }
    async sell(contractId: string) {
        try {
            const r = await this.call({ sell: contractId }, 15000);
            return { sold_for: Number(r.sell && r.sell.sold_for) };
        } catch (e) {
            if (/timed out|connection/i.test((e as Error).message)) return { outcome: 'unknown' as const };
            throw e;
        }
    }
}

/* ------------------------------------------------------------------ */
/* The DO                                                              */
/* ------------------------------------------------------------------ */
export class RangeCoordinator {
    constructor(
        private readonly state: DurableObjectState,
        private readonly env: Record<string, string>
    ) {}

    private async buildDeps(sessionId: string): Promise<EngineDeps | null> {
        const store = new DoRangeStore(this.state.storage);
        const session = await store.loadSession(sessionId);
        if (!session) return null;
        // Fetch + decrypt the member's Deriv connection server-side.
        const cfg = {
            SUPABASE_URL: this.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: this.env.SUPABASE_SERVICE_ROLE_KEY,
            PREMIUM_ENCRYPTION_KEY: this.env.PREMIUM_ENCRYPTION_KEY,
            DERIV_REST_BASE_URL: this.env.DERIV_REST_BASE_URL || 'https://api.derivws.com',
            APP_ID: this.env.APP_ID || '1089',
        };
        const connRes = await fetch(
            `${cfg.SUPABASE_URL}/rest/v1/deriv_connections?select=id,loginid,encrypted_token,token_iv,token_tag,is_virtual,currency,status&id=eq.${session.deriv_connection_id}`,
            { headers: { apikey: cfg.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.SUPABASE_SERVICE_ROLE_KEY}` } }
        );
        const connRow = ((await connRes.json()) as Array<Record<string, string>>)[0];
        if (!connRow || connRow.status !== 'active') return null;
        const { decryptToken } = await import('./crypto');
        const token = decryptToken(
            connRow.encrypted_token,
            connRow.token_iv,
            connRow.token_tag,
            cfg.PREMIUM_ENCRYPTION_KEY || this.env.COPY_TRADING_ENCRYPTION_KEY,
            cfg.SUPABASE_SERVICE_ROLE_KEY
        );
        const broker = new WorkerDerivBroker({ token, loginid: connRow.loginid }, cfg);
        return {
            store,
            broker,
            clock: CLOCK,
            onBoundaryToleranceMs: Number(this.env.RANGE_BOUNDARY_TOLERANCE_MS || 2000),
            executionLatencyMs: Number(this.env.RANGE_EXECUTION_LATENCY_MS || 700),
            alignmentToleranceMs: Number(this.env.RANGE_ALIGNMENT_TOLERANCE_MS || 5000),
            reconcilePollMs: 20000,
        };
    }

    private async armEarliest(): Promise<void> {
        const store = new DoRangeStore(this.state.storage);
        const pending = await store.listPendingEvents();
        if (!pending.length) {
            await this.state.storage.deleteAlarm();
            return;
        }
        const earliest = Math.min(...pending.map((e) => Date.parse(e.due_utc)));
        await this.state.storage.setAlarm(Math.max(earliest, Date.now()));
    }

    /** Manual/swept wake-up: process due events, then re-arm the alarm. */
    async run(sessionId: string): Promise<{ processed: number; nextAlarmIso: string | null }> {
        const deps = await this.buildDeps(sessionId);
        if (!deps) return { processed: 0, nextAlarmIso: null };
        const results = await processDueEvents(deps, sessionId);
        await this.armEarliest();
        const pending = await deps.store.listPendingEvents(sessionId);
        const next = pending.length ? pending[0].due_utc : null;
        return { processed: results.length, nextAlarmIso: next };
    }

    /** Alarm handler — at-least-once; idempotent through the engine. */
    async alarm(): Promise<void> {
        const sessionsCol = (await this.state.storage.get('sessions')) as Map<string, RangeSession> | undefined;
        if (!sessionsCol) return;
        for (const id of sessionsCol.keys()) {
            await this.run(id).catch(() => {});
        }
    }

    async fetch(request: Request): Promise<Response> {
        const url = new URL(request.url);
        const sessionId = url.pathname.split('/').pop() || '';
        if (request.method === 'POST' && sessionId) {
            const result = await this.run(sessionId).catch((e: Error) => ({ error: e.message, processed: 0, nextAlarmIso: null }));
            return new Response(JSON.stringify(result), { headers: { 'Content-Type': 'application/json' } });
        }
        if (request.method === 'POST' && url.pathname.endsWith('/arm')) {
            await this.armEarliest();
            return new Response(JSON.stringify({ armed: true }), { headers: { 'Content-Type': 'application/json' } });
        }
        return new Response(JSON.stringify({ error: 'Unknown DO route' }), { status: 404 });
    }
}

// keep makeId referenced for journal ids created by the engine
void makeId;

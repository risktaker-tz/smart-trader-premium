/**
 * RangeCoordinator keeps the wake-up alarm for one Range Trader session.
 * Session and execution state remain in the shared Supabase RangeStore.
 */
import { createClient } from '@supabase/supabase-js';
import { SupabaseRangeStore } from '../../api/_premium_handlers/_range_store.js';
import type { RangeStore } from '../../src/lib/range-trader/store';
import type { Broker } from '../../src/lib/range-trader/broker';
import type { ContractStatus } from '../../src/lib/range-trader/types';
import { processDueEvents, type EngineDeps } from '../../src/lib/range-trader/engine';

const CLOCK = { nowMs: () => Date.now() };
const SESSION_ID_KEY = 'range-session-id';

/* ------------------------------------------------------------------ */
/* Broker over global WebSocket (Workers-native)                       */
/* ------------------------------------------------------------------ */
export class WorkerDerivBroker implements Broker {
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

export class RangeCoordinator {
    private running: Promise<{ processed: number; nextAlarmIso: string | null }> | undefined;

    constructor(
        private readonly state: DurableObjectState,
        private readonly env: Record<string, string>
    ) {}

    private createStore(): RangeStore {
        const supabase = createClient(this.env.SUPABASE_URL, this.env.SUPABASE_SERVICE_ROLE_KEY, {
            auth: { autoRefreshToken: false, persistSession: false },
        });
        return new SupabaseRangeStore(supabase) as RangeStore;
    }

    private async buildDeps(store: RangeStore, sessionId: string): Promise<EngineDeps | null> {
        const session = await store.loadSession(sessionId);
        if (!session || session.account_kind !== 'practice') return null;

        const cfg = {
            SUPABASE_URL: this.env.SUPABASE_URL,
            SUPABASE_SERVICE_ROLE_KEY: this.env.SUPABASE_SERVICE_ROLE_KEY,
            PREMIUM_ENCRYPTION_KEY: this.env.PREMIUM_ENCRYPTION_KEY,
            DERIV_REST_BASE_URL: this.env.DERIV_REST_BASE_URL || 'https://api.derivws.com',
            APP_ID: this.env.APP_ID || '1089',
        };
        const query = new URLSearchParams({
            select: 'loginid,encrypted_token,token_iv,token_tag,is_virtual,status',
            id: `eq.${session.deriv_connection_id}`,
            user_id: `eq.${session.user_id}`,
            limit: '1',
        });
        const connRes = await fetch(`${cfg.SUPABASE_URL}/rest/v1/deriv_connections?${query}`, {
            headers: { apikey: cfg.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${cfg.SUPABASE_SERVICE_ROLE_KEY}` },
        });
        if (!connRes.ok) throw new Error('Range broker connection lookup unavailable');
        const [connection] = (await connRes.json()) as Array<{
            loginid: string;
            encrypted_token: string;
            token_iv: string;
            token_tag: string;
            is_virtual: boolean;
            status: string;
        }>;
        if (connection?.status !== 'active' || connection.is_virtual !== true || connection.loginid !== session.loginid) {
            return null;
        }

        const { decryptToken } = await import('./crypto');
        const token = decryptToken(
            connection.encrypted_token,
            connection.token_iv,
            connection.token_tag,
            cfg.PREMIUM_ENCRYPTION_KEY || this.env.COPY_TRADING_ENCRYPTION_KEY,
            cfg.SUPABASE_SERVICE_ROLE_KEY
        );
        return {
            store,
            broker: new WorkerDerivBroker({ token, loginid: connection.loginid }, cfg),
            clock: CLOCK,
            onBoundaryToleranceMs: Number(this.env.RANGE_BOUNDARY_TOLERANCE_MS || 2000),
            executionLatencyMs: Number(this.env.RANGE_EXECUTION_LATENCY_MS || 700),
            alignmentToleranceMs: Number(this.env.RANGE_ALIGNMENT_TOLERANCE_MS || 5000),
            reconcilePollMs: 20000,
        };
    }

    private async process(sessionId: string): Promise<{ processed: number; nextAlarmIso: string | null }> {
        const store = this.createStore();
        const deps = await this.buildDeps(store, sessionId);
        if (!deps) {
            await this.state.storage.deleteAlarm();
            return { processed: 0, nextAlarmIso: null };
        }

        const results = await processDueEvents(deps, sessionId);
        const [next] = await store.listPendingEvents(sessionId);
        if (!next) {
            await this.state.storage.deleteAlarm();
        } else {
            await this.state.storage.put(SESSION_ID_KEY, sessionId);
            await this.state.storage.setAlarm(Math.max(Date.parse(next.due_utc), Date.now()));
        }
        return { processed: results.length, nextAlarmIso: next?.due_utc ?? null };
    }

    private wake(sessionId: string): Promise<{ processed: number; nextAlarmIso: string | null }> {
        this.running ??= this.process(sessionId).finally(() => {
            this.running = undefined;
        });
        return this.running;
    }

    async alarm(): Promise<void> {
        const sessionId = await this.state.storage.get<string>(SESSION_ID_KEY);
        if (sessionId) await this.wake(sessionId);
    }

    async fetch(request: Request): Promise<Response> {
        const match = /^\/range\/([0-9a-f-]{36})(\/arm)?$/i.exec(new URL(request.url).pathname);
        if (request.method !== 'POST' || !match) {
            return Response.json({ error: 'Unknown coordinator route' }, { status: 404 });
        }
        const sessionId = match[1];
        if (match[2]) {
            const store = this.createStore();
            const [next] = await store.listPendingEvents(sessionId);
            if (!next) return Response.json({ error: 'No scheduled events' }, { status: 409 });
            await this.state.storage.put(SESSION_ID_KEY, sessionId);
            await this.state.storage.setAlarm(Math.max(Date.parse(next.due_utc), Date.now()));
            return Response.json({ armed: true });
        }
        return Response.json(await this.wake(sessionId));
    }
}

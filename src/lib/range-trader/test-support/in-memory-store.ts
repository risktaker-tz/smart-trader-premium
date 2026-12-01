/**
 * Range Trader — in-memory RangeStore implementation for tests and simulated
 * runs. Same contract as the Supabase/Durable-Object stores. Unique
 * constraints are enforced in-memory exactly where the DB enforces them
 * (intent boundary_id, settlement broker_contract_id+loginid).
 */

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
} from '../types';
import { CancelEventFilter, RangeStore } from '../store';

export class InMemoryRangeStore implements RangeStore {
    sessions = new Map<string, RangeSession>();
    layers = new Map<string, RangeLayer>();
    events: RangeEvent[] = [];
    intents: RangeTradeIntent[] = [];
    contracts: RangeContract[] = [];
    settlements: RangeSettlement[] = [];
    journal: RangeJournalEntry[] = [];
    incidents: RangeIncident[] = [];
    commands: Array<{ session_id: string; actor: string; command: string; payload: Record<string, unknown> | null }> = [];
    entitlement: EntitlementSnapshot = {
        subscription_active: true,
        trading_enabled: true,
        global_new_buys_enabled: true,
        autonomous_enabled: true,
        min_autonomous_seconds: 900,
        permission_epoch: 1,
        deriv_token_valid: true,
    };
    accounts = new Map<string, AccountSnapshot>();

    async loadSession(id: string): Promise<RangeSession | null> {
        const s = this.sessions.get(id);
        return s ? { ...s } : null;
    }
    async saveSession(s: RangeSession): Promise<void> {
        this.sessions.set(s.id, { ...s });
    }
    async listLayers(sessionId: string): Promise<RangeLayer[]> {
        return [...this.layers.values()].filter(l => l.session_id === sessionId).map(l => ({ ...l }));
    }
    async saveLayer(l: RangeLayer): Promise<void> {
        this.layers.set(l.id, { ...l });
    }
    async listPendingEvents(sessionId?: string | null): Promise<RangeEvent[]> {
        return this.events
            .filter(e => e.status === 'pending' && (sessionId == null || e.session_id === sessionId))
            .map(e => ({ ...e }));
    }
    async putEvent(e: RangeEvent): Promise<void> {
        const dup = this.events.find(x => x.dedupe_key === e.dedupe_key && x.status === 'pending');
        if (dup) return; // dedupe key uniqueness for pending events
        this.events.push({ ...e });
    }
    async markEvent(id: string, status: RangeEventStatus, attemptDelta = 0): Promise<void> {
        const e = this.events.find(x => x.id === id);
        if (e) {
            e.status = status;
            e.attempt += attemptDelta;
            e.updated_at = new Date().toISOString();
        }
    }
    async cancelEvents(filter: CancelEventFilter): Promise<number> {
        let n = 0;
        for (const e of this.events) {
            if (e.status !== 'pending') continue;
            if (e.session_id !== filter.session_id) continue;
            if (filter.layer_id != null && e.layer_id !== filter.layer_id) continue;
            if (filter.kinds && !filter.kinds.includes(e.kind as RangeEventKind)) continue;
            e.status = 'cancelled';
            n += 1;
        }
        return n;
    }
    async findIntent(boundaryIdKey: string, attemptSlot = 0): Promise<RangeTradeIntent | null> {
        const i = this.intents.find(x => x.boundary_id === boundaryIdKey && x.attempt_slot === attemptSlot);
        return i ? { ...i } : null;
    }
    async putIntent(i: RangeTradeIntent): Promise<void> {
        const dup = this.intents.find(x => x.boundary_id === i.boundary_id && x.attempt_slot === i.attempt_slot);
        if (dup) throw new Error('unique constraint violation: range_trade_intents_boundary');
        this.intents.push({ ...i });
    }
    async saveIntent(i: RangeTradeIntent): Promise<void> {
        const idx = this.intents.findIndex(x => x.id === i.id);
        if (idx >= 0) this.intents[idx] = { ...i };
    }
    async listStuckIntents(olderThanUtc: string): Promise<RangeTradeIntent[]> {
        const t = Date.parse(olderThanUtc);
        return this.intents.filter(i => Date.parse(i.created_at) < t && (i.status === 'outcome_unknown' || i.status === 'persisted')).map(i => ({ ...i }));
    }
    async countLayerInFlight(sessionId: string, layerId: string): Promise<number> {
        return this.intents.filter(i => i.session_id === sessionId && i.layer_id === layerId &&
            (i.status === 'submitted' || i.status === 'outcome_unknown')).length;
    }
    async saveContract(c: RangeContract): Promise<void> {
        const idx = this.contracts.findIndex(x => x.id === c.id);
        if (idx >= 0) this.contracts[idx] = { ...c };
        else this.contracts.push({ ...c });
    }
    async loadContractByBrokerId(brokerContractId: string, loginid: string): Promise<RangeContract | null> {
        const c = this.contracts.find(x => x.broker_contract_id === brokerContractId && x.loginid === loginid);
        return c ? { ...c } : null;
    }
    async listOpenContracts(sessionId?: string): Promise<RangeContract[]> {
        return this.contracts.filter(c => c.status === 'open' && (sessionId == null || c.session_id === sessionId)).map(c => ({ ...c }));
    }
    async saveSettlement(s: RangeSettlement): Promise<void> {
        const dup = this.settlements.find(x => x.broker_contract_id === s.broker_contract_id && x.loginid === s.loginid);
        if (dup) throw new Error('unique constraint violation: one settlement per broker contract');
        this.settlements.push({ ...s });
    }
    async hasSettlement(brokerContractId: string, loginid: string): Promise<boolean> {
        return this.settlements.some(x => x.broker_contract_id === brokerContractId && x.loginid === loginid);
    }
    async putJournal(e: RangeJournalEntry): Promise<void> {
        this.journal.push({ ...e });
    }
    async putIncident(i: RangeIncident): Promise<void> {
        this.incidents.push({ ...i });
    }
    async putCommandAudit(sessionId: string, actor: string, command: string, payload: Record<string, unknown> | null): Promise<void> {
        this.commands.push({ session_id: sessionId, actor, command, payload });
    }
    async getEntitlement(_userId: string): Promise<EntitlementSnapshot> {
        return { ...this.entitlement };
    }
    async getAccount(loginid: string): Promise<AccountSnapshot> {
        const a =
            this.accounts.get(loginid) ??
            ({ loginid, is_virtual: true, currency: 'USD', balance: 10000, open_exposure: 0, open_contract_count: 0, today_realized_pl: 0 } as AccountSnapshot);
        // exposure derived from open contracts
        const open = this.contracts.filter(c => c.loginid === loginid && (c.status as ContractStatus) === 'open');
        return { ...a, open_exposure: open.reduce((s, c) => s + c.stake, 0), open_contract_count: open.length };
    }
}

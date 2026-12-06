const { resolveMinAutonomousSeconds } = require('./_autonomous_duration');
/**
 * Range Trader — Supabase-backed RangeStore implementation (migration 0006).
 * The engine programs against the RangeStore interface; this adapter maps it
 * onto the range_* tables with service-role access (server-only). Unique
 * constraints on range_trade_intents and range_settlements enforce
 * exactly-once semantics at the DB layer.
 */
const { makeId } = require('../_range_core/store');

const nowIso = () => new Date().toISOString();
const num = (v) => (v == null ? null : Number(v));

class SupabaseRangeStore {
    constructor(supabase, broker = null) {
        this.supabase = supabase;
        this.broker = broker;
    }

    async loadSession(id) {
        const { data, error } = await this.supabase.from('range_sessions').select('*').eq('id', id).maybeSingle();
        if (error) throw error;
        if (!data) return null;
        return { ...data, strategy: data.strategy || {} };
    }

    async saveSession(s) {
        const row = { ...s, updated_at: nowIso() };
        const { data, error } = await this.supabase.from('range_sessions')
            .update(row).eq('id', row.id).lte('generation', row.generation).select('id');
        if (error) throw error;
        if (data.length) return;

        // A previously stored session may have a newer STOP generation.
        // Ignore that conflict instead of writing the stale snapshot.
        const inserted = await this.supabase.from('range_sessions')
            .upsert(row, { onConflict: 'id', ignoreDuplicates: true });
        if (inserted.error) throw inserted.error;
    }

    async listLayers(sessionId) {
        const { data, error } = await this.supabase
            .from('range_layers')
            .select('*')
            .eq('session_id', sessionId)
            .order('seq', { ascending: true });
        if (error) throw error;
        return (data || []).map((l) => ({ ...l, config: l.config || {} }));
    }

    async saveLayer(l) {
        const row = { ...l, updated_at: nowIso() };
        const { error } = await this.supabase.from('range_layers').upsert(row);
        if (error) throw error;
    }

    async listPendingEvents(sessionId) {
        let q = this.supabase.from('range_events').select('*').eq('status', 'pending');
        if (sessionId) q = q.eq('session_id', sessionId);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
    }

    async putEvent(e) {
        const { error } = await this.supabase.from('range_events').upsert(e, { onConflict: 'id' });
        if (error && !/duplicate|unique/i.test(String(error.message))) {
            // dedupe_key partial-unique conflicts mean an equivalent pending
            // event exists — idempotent no-op, not a failure.
            throw error;
        }
    }

    async claimEvent(event) {
        const { data, error } = await this.supabase.from('range_events')
            .update({ status: 'running', attempt: event.attempt + 1, updated_at: nowIso() })
            .eq('id', event.id).eq('status', 'pending').eq('attempt', event.attempt).select('id');
        if (error) throw error;
        return data.length === 1;
    }

    async markEvent(id, status, attemptDelta = 0) {
        const update = { status, updated_at: nowIso() };
        if (attemptDelta) {
            const { data, error } = await this.supabase.from('range_events').select('attempt').eq('id', id).maybeSingle();
            if (error) throw error;
            update.attempt = (num(data?.attempt) ?? 0) + attemptDelta;
        }
        const { error } = await this.supabase.from('range_events').update(update).eq('id', id);
        if (error) throw error;
    }

    async cancelEvents(filter) {
        let q = this.supabase.from('range_events').update({ status: 'cancelled', updated_at: nowIso() }).eq('session_id', filter.session_id).eq('status', 'pending');
        if (filter.layer_id) q = q.eq('layer_id', filter.layer_id);
        if (filter.kinds && filter.kinds.length) q = q.in('kind', filter.kinds);
        const { error } = await q;
        if (error) throw error;
    }

    async findIntent(boundaryId, attemptSlot = 0) {
        const { data, error } = await this.supabase
            .from('range_trade_intents')
            .select('*')
            .eq('boundary_id', boundaryId)
            .eq('attempt_slot', attemptSlot)
            .maybeSingle();
        if (error) throw error;
        return data || null;
    }

    async putIntent(i) {
        const { error } = await this.supabase.from('range_trade_intents').upsert(i, { onConflict: 'id' });
        if (error) {
            if (/duplicate|unique|range_trade_intents_session_id_layer_id_boundary_id/i.test(String(error.message))) {
                throw new Error('unique constraint violation: intent already persisted for this boundary');
            }
            throw error;
        }
    }

    async saveIntent(i) {
        const { error } = await this.supabase.from('range_trade_intents').upsert({ ...i, updated_at: nowIso() }, { onConflict: 'id' });
        if (error) throw error;
    }

    async claimSubmission(intent, generation) {
        const { data, error } = await this.supabase.rpc('fn_range_claim_submission', {
            p_session_id: intent.session_id,
            p_intent_id: intent.id,
            p_generation: generation,
            p_submitted_utc: intent.submitted_utc,
        });
        if (error) throw error;
        return data === true;
    }

    async listStuckIntents(olderThanUtc) {
        const { data, error } = await this.supabase
            .from('range_trade_intents')
            .select('*')
            .in('status', ['persisted', 'outcome_unknown', 'submitted'])
            .lt('created_at', olderThanUtc)
            .limit(200);
        if (error) throw error;
        return data || [];
    }

    // Buys transmitted but not yet reconciled for one layer — they reserve
    // the layer's individual max-trades capacity (§4).
    async countLayerInFlight(sessionId, layerId) {
        const { count, error } = await this.supabase
            .from('range_trade_intents')
            .select('id', { count: 'exact', head: true })
            .eq('session_id', sessionId)
            .eq('layer_id', layerId)
            .in('status', ['submitted', 'outcome_unknown']);
        if (error) throw error;
        return count || 0;
    }

    async saveContract(c) {
        const { error } = await this.supabase.from('range_contracts').upsert({ ...c, updated_at: nowIso() }, { onConflict: 'id' });
        if (error) throw error;
    }

    async loadContractByBrokerId(brokerContractId, loginid) {
        const { data, error } = await this.supabase
            .from('range_contracts')
            .select('*')
            .eq('broker_contract_id', String(brokerContractId))
            .eq('loginid', loginid)
            .maybeSingle();
        if (error) throw error;
        return data || null;
    }

    async listOpenContracts(sessionId) {
        let q = this.supabase.from('range_contracts').select('*').eq('status', 'open');
        if (sessionId) q = q.eq('session_id', sessionId);
        const { data, error } = await q.limit(200);
        if (error) throw error;
        return data || [];
    }

    async saveSettlement(s) {
        const { error } = await this.supabase.from('range_settlements').upsert(s, { onConflict: 'id' });
        if (error && /duplicate|unique/i.test(String(error.message))) {
            throw new Error('unique constraint violation: settlement already recorded for this broker contract');
        }
        if (error) throw error;
    }

    async hasSettlement(brokerContractId, loginid) {
        const { data, error } = await this.supabase
            .from('range_settlements')
            .select('id')
            .eq('broker_contract_id', String(brokerContractId))
            .eq('loginid', loginid)
            .limit(1);
        if (error) throw error;
        return (data || []).length > 0;
    }

    async putJournal(e) {
        const { error } = await this.supabase.from('range_journal_entries').insert(e);
        if (error) throw error;
    }

    async putIncident(i) {
        const { error } = await this.supabase.from('range_incidents').insert(i);
        if (error) throw error;
    }

    async putCommandAudit(sessionId, actor, command, payload) {
        const { error } = await this.supabase.from('range_command_audit').insert({
            id: makeId(),
            session_id: sessionId,
            actor,
            command,
            payload: payload || null,
        });
        if (error) throw error;
    }

    async getEntitlement(userId) {
        const supabase = this.supabase;
        let connection = supabase.from('deriv_connections').select('id').eq('user_id', userId).eq('status', 'active').is('revoked_at', null);
        if (this.broker) connection = connection.eq('loginid', this.broker.creds.loginid);
        const [
            { data: sub }, { data: trading }, { data: settings }, { data: permission }, { data: activeConnections },
        ] = await Promise.all([
            supabase.rpc('fn_has_active_subscription', { p_user_id: userId }),
            supabase.rpc('fn_is_trading_enabled', { p_user_id: userId }),
            supabase.from('app_settings').select('*').limit(200),
            supabase.from('trading_permissions').select('revocation_epoch').eq('user_id', userId).maybeSingle(),
            connection.limit(1),
        ]);
        const map = {};
        for (const row of settings || []) map[row.key] = row.value;
        return {
            subscription_active: sub === true,
            trading_enabled: trading === true,
            global_new_buys_enabled: map.premium_global_new_buys_enabled !== 'false' && map.premium_global_new_buys_enabled !== false,
            autonomous_enabled: map.premium_autonomous_enabled !== 'false' && map.premium_autonomous_enabled !== false,
            min_autonomous_seconds: resolveMinAutonomousSeconds(map.premium_min_autonomous_seconds),
            permission_epoch: num(permission?.revocation_epoch) ?? 0,
            deriv_token_valid: Boolean(activeConnections?.length),
        };
    }

    async getAccount(loginid) {
        // Balance/open exposure derive from the broker + open range contracts.
        const [{ data: open, error }, { data: settled, error: settlementError }, identity] = await Promise.all([
            this.supabase.from('range_contracts').select('stake').eq('loginid', loginid).eq('status', 'open'),
            this.supabase.from('range_settlements').select('profit').eq('loginid', loginid)
                .gte('settled_utc', new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString()),
            this.broker ? this.broker.identity() : null,
        ]);
        if (error || settlementError) throw error || settlementError;
        const openExposure = (open || []).reduce((sum, contract) => sum + num(contract.stake), 0);
        const todayPl = (settled || []).reduce((sum, settlement) => sum + num(settlement.profit), 0);
        return {
            loginid,
            is_virtual: identity?.is_virtual ?? loginid.startsWith('VR'),
            currency: identity?.currency ?? 'USD',
            balance: identity?.balance ?? 0,
            open_exposure: openExposure,
            open_contract_count: (open || []).length,
            today_realized_pl: todayPl,
        };
    }
}

module.exports = { SupabaseRangeStore };

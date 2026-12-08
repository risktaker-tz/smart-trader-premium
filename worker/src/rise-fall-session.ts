import { DurableObject } from 'cloudflare:workers';
import * as deriv from '../../api/_premium_handlers/_deriv.js';
import { GOLD_MIN_SETTING, GOLD_SYMBOL, goldCatalog, goldDurationSupported, goldMarketIsOpen, goldMinimum,
    goldTradingHours, nextGoldRecheck } from '../../src/lib/range-trader/gold-rise-fall.js';
import { getAppSettings } from '../../api/_premium_handlers/_prem.js';
import { authorizePurchase } from '../../api/_premium_handlers/_purchase_authorization.js';
import { SIGNAL_LAB_MIN_SECONDS } from '../../api/_premium_handlers/_signal_lab_schedule.js';
import { decryptSecret, serviceClient } from '../../api/_premium_handlers/_prem.js';
import {
    calculateNextStake, createTradingLabSession, processTradeResult,
    type TradingLabStakeConfig,
} from '../../src/pages/digit-trading-lab/trading-lab-money-management';
import type { SessionState } from '../../src/pages/digit-trading-lab/digit-trading-engine';

const STRATEGY = 'rise_fall_settlement';
const RUNNING = ['ready', 'running', 'waiting_contract'];
const RECOVERY_DELAY = 30_000;
const INITIAL_SYNC_DEADLINE = 60_000;
const SCHEDULED_FALLBACK_MIN_SECONDS = 900;
const ENTRY_RETRY_DELAY = 3_000;
const SETTLEMENT_RETRY_DELAY = 2_000;
const MAX_SETTLEMENT_RETRY_DELAY = 15_000;
const SECOND_MS = 1000;
const SIGNAL_QUOTE_GUARD_MS = 5000;
const signalQuoteLongEnough = (expiry: number | null | undefined, nowMs: number) =>
    typeof expiry === 'number' && Number.isFinite(expiry) &&
    expiry - nowMs >= SIGNAL_LAB_MIN_SECONDS * SECOND_MS + SIGNAL_QUOTE_GUARD_MS;

export function signalLabForceSyncCanAlign(periodSeconds: number, anchorMs: number, nowMs: number): boolean {
    // Deriv's shared aligned-expiry path requires a period of at least 30 minutes.
    if (!Number.isSafeInteger(periodSeconds) || periodSeconds < 1800 || !Number.isFinite(anchorMs)) return false;
    const periodMs = periodSeconds * SECOND_MS;
    return signalQuoteLongEnough(Math.floor(anchorMs / periodMs) * periodMs + periodMs, nowMs);
}
type ContractStatus = Awaited<ReturnType<typeof deriv.getContractStatus>> |
    NonNullable<Awaited<ReturnType<typeof deriv.getSettledContract>>>;
const terminal = (status: ContractStatus) =>
    ['won', 'lost', 'sold'].includes(status.status) || status.is_settled === true;
const iso = (ms: number) => new Date(ms).toISOString();

function checked<T>(result: { data: T; error: unknown }): T {
    if (result.error) throw new Error('Could not persist or load Rise/Fall state.');
    return result.data;
}

type EntryStage = 'rise_fall_link' | 'rise_fall_connection' | 'rise_fall_quote';
const entryFailure = (cause: unknown, entryStage: EntryStage) =>
    Object.assign(new Error('Rise/Fall failed before sending a purchase.'), cause, { entryStage });

type BrokerPurchase = Awaited<ReturnType<typeof deriv.buyContract>>;
type Acknowledgement = { intentId: string; purchase: BrokerPurchase; quotedExpiry: number | null };
type UnsentPurchase = { intentId: string; reason: string };
type Configuration = TradingLabStakeConfig & {
    duration: number;
    signal_duration_override?: boolean;
    signal_force_layer_v2?: boolean;
    signal_force_first_expiry?: number | null;
    goldRiseFall?: boolean;
    scheduledEntryV1?: boolean;
    unit: 's' | 'm' | 'h' | 'd';
    forceSync: boolean;
    exactForceSyncV2?: boolean;
};
type Session = {
    id: string;
    user_id: string;
    deriv_connection_id: string;
    loginid: string;
    is_virtual: boolean;
    status: string;
    currency: string;
    symbol: string;
    contract_type: 'CALL' | 'PUT';
    generation: number;
    trade_count: number;
    created_at?: string;
    scheduled_entry?: string | null;
    session_end: string | null;
    base_stake: number;
    duration_seconds: number;
    max_trades: number;
    strategy_config: Configuration;
};
type Position = {
    id: string;
    intent_id: string;
    broker_contract_id: string;
    expiry_time: string | null;
    purchase_time: string | null;
    stake: number;
};

export class RiseFallSession extends DurableObject {
    protected get signalLab() { return false; }
    private goldProviderCatalog?: { at: number; catalog: ReturnType<typeof goldCatalog> };
    private pending: Promise<unknown> = Promise.resolve();
    private resaleOffer?: { id: string; expires: number; offerId?: string; quote: Awaited<ReturnType<typeof deriv.quoteEarlySale>> };
    private resaleRequest?: { id: string; work: Promise<Response> };
    private resaleRetryAt = 0;
    private get storage() { return this.ctx.storage; }

    private exclusive<T>(action: () => Promise<T>) {
        const work = this.pending.then(action);
        this.pending = work.catch(() => undefined);
        return work;
    }

    async fetch(request: Request) {
        const input = await request.json() as {
            id: string; action: 'arm' | 'reconcile' | 'quote' | 'sell'; contract?: string; price?: number; offer?: string;
        };
        // Read-only offer polling must never hold the lock used by the settlement alarm.
        if (input.action === 'quote') return this.resaleResponse(input.id, input.contract);
        return this.exclusive(async () => {
            const session = await this.load(input.id);
            if (!session) return Response.json({ error: 'Rise/Fall session unavailable.' }, { status: 404 });
            if (input.action === 'arm') {
                await this.storage.put('session', input.id);
                if (!(await this.storage.getAlarm())) {
                    const due = this.signalLab || this.isScheduledFirstEntry(session) || this.usesExactForceSync(session) ? Date.parse(session.scheduled_entry ?? '') : NaN;
                    const position = this.signalLab || this.usesExactForceSync(session) ? await this.openPosition(session) : null;
                    if (!this.signalLab || RUNNING.includes(session.status) || position) {
                        const expiry = Date.parse(position?.expiry_time ?? '');
                        const at = position && Number.isFinite(expiry) ? this.signalForceSettlementWake(session, expiry)
                            : Number.isFinite(due) && RUNNING.includes(session.status) ? due : Date.now();
                        await this.storage.setAlarm(Math.max(Date.now(), at));
                    }
                }
                return Response.json({ armed: true });
            }
            const position = await this.openPosition(session);
            if (input.action === 'reconcile') {
                const now = Date.now();
                const expiry = Date.parse(position?.expiry_time ?? '');
                if (expiry <= now) {
                    const cooldown = (await this.storage.get<number>('brokerRetryAt')) ?? 0;
                    const alarm = await this.storage.getAlarm();
                    const next = Math.max(now, cooldown);
                    if (alarm == null || alarm > next + MAX_SETTLEMENT_RETRY_DELAY) {
                        await this.storage.put('session', session.id);
                        await this.storage.setAlarm(next);
                    }
                }
                return Response.json({ scheduled: true });
            }
            if (!position || position.id !== input.contract) {
                return Response.json({ error: 'This contract is no longer open.' }, { status: 409 });
            }
            if (input.action !== 'sell') return Response.json({ error: 'Invalid contract action.' }, { status: 400 });
            if (this.signalLab) {
                if (Date.parse(position.expiry_time ?? '') <= Date.now()) {
                    return Response.json({ error: 'This contract is no longer open.' }, { status: 409 });
                }
                if (await this.storage.get<string>('signalLabResalePending') === position.id) {
                    return Response.json({ error: 'A resale was already submitted for this contract. Check its status.', code: 'sale_outcome_unknown' }, { status: 409 });
                }
                const offer = this.resaleOffer;
                if (!offer || offer.id !== position.id || offer.expires <= Date.now() || !offer.offerId ||
                    offer.offerId !== input.offer || offer.quote?.sell_price !== input.price ||
                    !Number.isFinite(input.price) || Number(input.price) <= 0) {
                    return Response.json({ error: 'Get a fresh Deriv offer before confirming resale.' }, { status: 409 });
                }
                this.resaleOffer = undefined;
            }
            const creds = await this.credentials(session);
            const quote = await deriv.quoteEarlySale(creds, position.broker_contract_id, { useOpenBid: true });
            if (!quote || !Number.isFinite(input.price) || quote.sell_price == null ||
                quote.sell_price < Number(input.price)) {
                return Response.json({ error: 'The sale quote changed or Deriv no longer offers resale.' }, { status: 409 });
            }
            if (this.signalLab) await this.storage.put('signalLabResalePending', position.id);
            try {
                const sale = await deriv.sellContract(creds, {
                    contract_id: position.broker_contract_id, price: Number(input.price),
                });
                if (String(sale.contract_id) !== position.broker_contract_id) throw new Error('Sale outcome unconfirmed.');
                // Stop is persisted before a settlement can advance the session.
                await this.stop(session, 'manual_sale');
                await this.storage.setAlarm(Date.now());
                return Response.json({ sold: true });
            } catch (error) {
                // Only an explicit Deriv rejection releases the sale fence.
                // A timeout or missing acknowledgement might mean it executed.
                if (this.signalLab && (error as { derivCode?: string })?.derivCode) {
                    await this.storage.delete('signalLabResalePending');
                    return Response.json({ error: 'Deriv did not accept this resale. Get a new offer before trying again.' }, { status: 409 });
                }
                await this.storage.setAlarm(Date.now());
                return Response.json({ error: 'Sale could not be confirmed. Refresh before taking another action.',
                    ...(this.signalLab ? { code: 'sale_outcome_unknown' } : {}) }, { status: 502 });
            }
        });
    }

    private async resaleResponse(id: string, contract?: string): Promise<Response> {
        const session = await this.load(id);
        const position = session ? await this.openPosition(session) : null;
        if (!session || !position || position.id !== contract ||
            Date.parse(position.expiry_time ?? '') <= Date.now()) {
            return Response.json({ error: 'This contract is no longer open.' }, { status: 409 });
        }
        if (this.signalLab && await this.storage.get<string>('signalLabResalePending') === position.id) {
            return Response.json({ error: 'Resale already submitted. Waiting for Deriv confirmation.', code: 'sale_outcome_unknown' }, { status: 409 });
        }
        const cached = this.resaleOffer;
        if (cached?.id === position.id && cached.expires > Date.now()) {
            return Response.json({ quote: cached.quote, ...(cached.offerId ? { offer_id: cached.offerId } : {}) });
        }
        if (Date.now() < this.resaleRetryAt) {
            return Response.json({ error: 'Deriv resale offer is temporarily unavailable.' }, { status: 429 });
        }
        const existing = this.resaleRequest;
        if (existing?.id === position.id) return (await existing.work).clone();
        const work = (async () => {
            try {
                const creds = await this.credentials(session);
                const quote = await deriv.quoteEarlySale(creds, position.broker_contract_id, { useOpenBid: true });
                const offerId = this.signalLab && Number.isFinite(quote?.sell_price) && Number(quote?.sell_price) > 0
                    ? crypto.randomUUID() : undefined;
                this.resaleOffer = { id: position.id, expires: Date.now() + 20_000, quote, offerId };
                return Response.json({ quote, ...(offerId ? { offer_id: offerId } : {}) });
            } catch (error) {
                const retryAt = Number((error as { retryAtMs?: number })?.retryAtMs) || 0;
                this.resaleRetryAt = Math.max(Date.now() + 10_000, retryAt);
                return Response.json({ error: 'Deriv resale offer is temporarily unavailable.' }, { status: retryAt ? 429 : 502 });
            }
        })();
        this.resaleRequest = { id: position.id, work };
        try { return (await work).clone(); }
        finally { if (this.resaleRequest?.work === work) this.resaleRequest = undefined; }
    }

    async alarm() {
        return this.exclusive(async () => {
            const id = await this.storage.get<string>('session');
            if (!id) return;
            try {
                const session = await this.load(id);
                if (session) await this.advance(session);
                await this.storage.delete('retries');
                await this.storage.delete('brokerRetryAt');
            } catch (error) {
                const attempts = (await this.storage.get<number>('retries') ?? 0) + 1;
                await this.storage.put('retries', attempts);
                // Alarms are scoped to one active or unresolved session. Delay
                // recovery during broker or database outages.
                const failure = error as { retryAtMs?: number; settlement?: boolean; brokerStage?: string; derivCode?: string;
                    entryStage?: EntryStage; statusCode?: number; brokerRateLimited?: boolean };
                const session = failure.entryStage ? await this.load(id).catch(() => null) : null;
                if (session && RUNNING.includes(session.status)) {
                    const relink = failure.statusCode === 401;
                    if (relink) {
                        await this.stop(session, 'rise_fall_relink');
                        return;
                    }
                    const deadline = this.initialSyncDeadline(session);
                    const entryDelay = deadline !== null ? ENTRY_RETRY_DELAY
                        : Math.min(900_000, RECOVERY_DELAY * 2 ** Math.min(attempts, 5));
                    const time = Math.max(Date.now() + entryDelay, Number(failure.retryAtMs) || 0);
                    const fallback = this.scheduledFallback(session);
                    const retryAt = fallback && Date.now() < fallback.starts && time >= fallback.starts
                        ? Math.max(fallback.starts, Number(failure.retryAtMs) || 0) : time;
                    if (deadline !== null && retryAt >= deadline && (!fallback || retryAt >= fallback.ends)) {
                        const forceExpiry = this.signalForceFirstExpiry(session);
                        const temporaryConnection = failure.entryStage === 'rise_fall_connection' &&
                            (failure.brokerRateLimited === true || failure.statusCode === 502 ||
                                (!failure.derivCode && failure.statusCode == null));
                        if (forceExpiry !== null && (failure.entryStage === 'rise_fall_quote' || temporaryConnection)) {
                            await this.deferSignalForceLayer(session, forceExpiry, Number(failure.retryAtMs) || 0);
                            return;
                        }
                        await this.stop(session, this.entryExpiryReason(session));
                        return;
                    }
                    await serviceClient().from('bot_sessions').update({ last_error: failure.entryStage, next_check_at: iso(retryAt) })
                        .eq('id', session.id).eq('generation', session.generation).in('status', RUNNING);
                    console.warn('Rise/Fall failed before purchase; retry scheduled', {
                        stage: failure.entryStage,
                        brokerStage: failure.brokerStage,
                        code: /^[a-z0-9_]+$/i.test(failure.derivCode ?? '') ? failure.derivCode : undefined,
                    });
                    await this.storage.setAlarm(retryAt);
                    return;
                }
                const delay = failure?.settlement
                    ? Math.min(MAX_SETTLEMENT_RETRY_DELAY, SETTLEMENT_RETRY_DELAY * 2 ** (attempts - 1))
                    : Math.min(900_000, RECOVERY_DELAY * 2 ** Math.min(attempts, 5));
                if (failure?.settlement && attempts === 1) {
                    console.warn('Rise/Fall settlement lookup will retry', {
                        stage: failure.brokerStage,
                        code: /^[a-z0-9_]+$/i.test(failure.derivCode ?? '') ? failure.derivCode : undefined,
                    });
                }
                const brokerRetryAt = Number(failure?.retryAtMs) || 0;
                if (brokerRetryAt > Date.now()) await this.storage.put('brokerRetryAt', brokerRetryAt);
                await this.storage.setAlarm(Math.max(Date.now() + delay, brokerRetryAt));
            }
        });
    }

    private async load(id: string): Promise<Session | null> {
        const client = serviceClient();
        if (this.signalLab && !checked(await client.from('premium_signal_lab_layers')
            .select('session_id').eq('session_id', id).maybeSingle())) return null;
        const columns = 'id,user_id,deriv_connection_id,loginid,is_virtual,status,currency,symbol,contract_type,generation,trade_count,base_stake,duration_seconds,max_trades,strategy_config,session_end,created_at,scheduled_entry';
        return checked(await client.from('bot_sessions').select(columns)
            .eq('id', id).eq('strategy_key', this.signalLab ? 'signal_lab_rise_fall' : STRATEGY).maybeSingle()) as Session | null;
    }

    private async signalLabStopReason(id: string): Promise<string | null> {
        const group = checked(await serviceClient().from('premium_signal_lab_layers')
            .select('premium_signal_lab_groups!inner(stop_reason)').eq('session_id', id).maybeSingle());
        const state = group?.premium_signal_lab_groups as unknown as { stop_reason: string | null } | null;
        return state ? state.stop_reason : 'signal_lab_group_missing';
    }

    private async openPosition(session: Session): Promise<Position | null> {
        return checked(await serviceClient().from('broker_contracts').select('id,intent_id,broker_contract_id,expiry_time,purchase_time,stake')
            .eq('session_id', session.id).eq('loginid', session.loginid).eq('status', 'open').maybeSingle());
    }

    private async credentials(session: Session) {
        const connection = checked(await serviceClient().from('deriv_connections').select('encrypted_token,token_iv,token_tag')
            .eq('id', session.deriv_connection_id).eq('user_id', session.user_id).eq('loginid', session.loginid)
            .eq('is_virtual', session.is_virtual).eq('currency', session.currency).eq('status', 'active')
            .is('revoked_at', null).maybeSingle());
        if (!connection) throw new Error('Linked Deriv account unavailable.');
        return {
            loginid: session.loginid,
            token: decryptSecret(connection.encrypted_token, connection.token_iv, connection.token_tag),
            is_virtual: session.is_virtual,
        };
    }

    private async stop(session: Session, reason: string) {
        const result = checked(await serviceClient().rpc('fn_request_stop', {
            p_session_id: session.id, p_actor: 'rise_fall', p_reason: reason, p_fencing_user: session.user_id,
        }));
        if (!result?.success) throw new Error('Could not stop this Rise/Fall session.');
    }

    private async cancelUnsentPurchase(session: Session, unsent: UnsentPurchase) {
        const client = serviceClient();
        checked(await client.from('trade_intents').update({ status: 'cancelled', resolved_at: iso(Date.now()) })
            .eq('id', unsent.intentId).eq('session_id', session.id).eq('status', 'in_flight'));
        if (!RUNNING.includes(session.status)) {
            await this.storage.deleteAlarm();
        } else if (unsent.reason === 'rise_fall_exact_sync_requote') {
            await this.deferExactFirstEntry(session);
        } else if (unsent.reason === 'scheduled_fallback_requote') {
            await this.rearmScheduledFallback(session);
        } else if (unsent.reason === 'signal_force_sync_requote') {
            const firstExpiry = this.signalForceFirstExpiry(session);
            if (firstExpiry !== null) await this.deferSignalForceLayer(session, firstExpiry);
            else {
                const due = Date.parse(session.scheduled_entry ?? '');
                if (Number.isFinite(due)) await this.storage.setAlarm(Math.max(Date.now(), due));
            }
        } else if (unsent.reason === 'requote') {
            // Requote the full term without an unresolved intent.
            await this.storage.setAlarm(Date.now() + 1000);
        } else {
            const shared = unsent.reason === 'denied' && this.signalLab
                ? await this.signalLabStopReason(session.id) : null;
            const reasons: Record<string, string> = {
                expired: 'subscription_inactive',
                start_expired: this.entryExpiryReason(session),
                purchase_paused: 'purchase_control_or_limit',
                unavailable: 'purchase_authorization_unavailable',
            };
            await this.stop(session, shared ?? reasons[unsent.reason] ?? 'purchase_control_or_limit');
            await this.storage.deleteAlarm();
        }
        await this.storage.delete('unsentPurchase');
    }

    private async persistAcknowledgement(session: Session, ack: Acknowledgement) {
        const client = serviceClient();
        const purchase = ack.purchase;
        const brokerId = String(purchase.contract_id);
        const expiry = purchase.expiry_time ?? ack.quotedExpiry;
        checked(await client.from('broker_contracts').upsert({
            user_id: session.user_id, session_id: session.id, intent_id: ack.intentId, loginid: session.loginid,
            broker_contract_id: brokerId, symbol: session.symbol, contract_type: session.contract_type,
            stake: purchase.buy_price, payout: purchase.payout,
            purchase_time: purchase.purchase_time ? iso(purchase.purchase_time) : null,
            expiry_time: expiry ? iso(expiry) : null,
        }, { onConflict: 'loginid,broker_contract_id', ignoreDuplicates: true }));
        const owned = checked(await client.from('broker_contracts').select('intent_id,session_id')
            .eq('loginid', session.loginid).eq('broker_contract_id', brokerId).single());
        if (owned?.intent_id !== ack.intentId || owned.session_id !== session.id) {
            throw new Error('Deriv contract ownership could not be established.');
        }
        checked(await client.from('trade_intents').update({
            status: 'confirmed', broker_contract_id: brokerId, resolved_at: iso(Date.now()),
        }).eq('id', ack.intentId).eq('session_id', session.id));
        await this.storage.delete('ack');
        // Schedule from broker data when available. A short wake handles
        // purchase replies that omit expiry without delaying registration.
        const wake = expiry != null ? this.signalForceSettlementWake(session, expiry) : Date.now() + 1_000;
        await this.storage.setAlarm(Math.max(Date.now(), wake));
    }

    private async contractStatus(session: Session, open: Position): Promise<ContractStatus | null> {
        const purchaseTime = Date.parse(open.purchase_time ?? '');
        const recordedExpiry = Date.parse(open.expiry_time ?? '');
        const expiryTime = Number.isFinite(recordedExpiry) ? recordedExpiry
            : purchaseTime + session.duration_seconds * 1_000;
        const expired = expiryTime <= Date.now();
        const creds = await this.credentials(session);
        const socket = await deriv.connectAuthenticatedSocket(creds);
        try {
            try {
                const status = await deriv.getContractStatus(creds, open.broker_contract_id, socket);
                if (String(status.contract_id) !== open.broker_contract_id) {
                    throw new Error('Deriv returned a mismatched contract.');
                }
                if ((terminal(status) && status.profit != null && Number.isFinite(status.profit)) || !expired) {
                    return status;
                }
            } catch (error) {
                if (!expired || (error as { brokerRateLimited?: boolean })?.brokerRateLimited) throw error;
            }
            return await deriv.getSettledContract(creds, open.broker_contract_id, { purchaseTime, expiryTime }, socket);
        } finally {
            try { socket.close(); } catch { /* already closed */ }
        }
    }

    private isScheduledFirstEntry(session: Session): boolean {
        return !this.signalLab && session.trade_count === 0 && session.strategy_config.forceSync === false &&
            session.strategy_config.scheduledEntryV1 === true;
    }

    private scheduledFallback(session: Session) {
        const due = Date.parse(session.scheduled_entry ?? '');
        if (!this.isScheduledFirstEntry(session) || !Number.isFinite(due) ||
            session.duration_seconds < SCHEDULED_FALLBACK_MIN_SECONDS) return null;
        return { starts: due + INITIAL_SYNC_DEADLINE, ends: due + session.duration_seconds * SECOND_MS };
    }

    private async rearmScheduledFallback(session: Session) {
        const fallback = this.scheduledFallback(session);
        if (fallback && Date.now() < fallback.ends) {
            await this.storage.setAlarm(Math.max(Date.now(), fallback.starts));
        } else {
            await this.stop(session, this.entryExpiryReason(session));
            await this.storage.deleteAlarm();
        }
    }

    private signalForceFirstExpiry(session: Session): number | null {
        const cfg = session.strategy_config;
        return this.signalLab && cfg.forceSync && cfg.signal_force_layer_v2 === true &&
            session.trade_count === 0 && Number.isSafeInteger(cfg.signal_force_first_expiry)
            ? Number(cfg.signal_force_first_expiry) * SECOND_MS : null;
    }

    private signalForceSettlementWake(session: Session, expiry: number): number {
        if (this.usesExactForceSync(session) && session.strategy_config.unit === 'd' &&
            (expiry + SECOND_MS) % (session.duration_seconds * SECOND_MS) === 0) return expiry + SECOND_MS;
        const boundary = this.signalForceFirstExpiry(session);
        // A broker-confirmed daily end-second represents the same candle.
        // Wake at its closing boundary, not one second before the next candle.
        return session.strategy_config.unit === 'd' && boundary !== null &&
            expiry === boundary - SECOND_MS ? boundary : expiry;
    }

    private async deferSignalForceLayer(session: Session, previousExpiry: number, notBefore = 0) {
        // Only before submitting a purchase. Consuming the stored shortened
        // expiry makes this a single retry, not an open-ended background loop.
        const period = session.duration_seconds * SECOND_MS;
        const now = Date.now();
        if (!Number.isSafeInteger(period) || period < SIGNAL_LAB_MIN_SECONDS * SECOND_MS) {
            await this.stop(session, 'signal_force_sync_window_too_short');
            await this.storage.deleteAlarm();
            return;
        }
        const available = Math.max(now, notBefore);
        const next = previousExpiry >= available ? previousExpiry : Math.ceil(available / period) * period;
        const nextEntry = iso(next);
        const changed = checked(await serviceClient().from('bot_sessions').update({
            strategy_config: { ...session.strategy_config, signal_force_first_expiry: null },
            scheduled_entry: nextEntry, next_check_at: nextEntry, last_error: 'signal_force_waiting_boundary',
        }).eq('id', session.id).eq('user_id', session.user_id).eq('generation', session.generation)
            .eq('trade_count', 0).in('status', RUNNING).select('id').maybeSingle());
        if (changed) await this.storage.setAlarm(next);
        else await this.storage.deleteAlarm();
    }

    private usesExactForceSync(session: Session): boolean {
        return !this.signalLab && session.strategy_config.forceSync && session.strategy_config.exactForceSyncV2 === true;
    }

    private async deferExactFirstEntry(session: Session, now = Date.now()) {
        const anchor = Date.parse(session.created_at ?? '');
        // Retry a definite expiry rejection once, strictly before any purchase.
        // An in-flight/ambiguous purchase never reaches this path.
        if (session.trade_count !== 0 || session.scheduled_entry || !Number.isFinite(anchor)) {
            await this.stop(session, 'rise_fall_sync_rejected');
            return;
        }
        const period = session.duration_seconds * SECOND_MS;
        const due = Math.max(Math.floor(anchor / period) + 1, Math.ceil(now / period)) * period;
        const entry = iso(due);
        const changed = checked(await serviceClient().from('bot_sessions').update({
            scheduled_entry: entry, next_check_at: entry, last_error: 'rise_fall_exact_sync_waiting',
        }).eq('id', session.id).eq('generation', session.generation)
            .eq('trade_count', 0).in('status', RUNNING).select('id').maybeSingle());
        if (changed) await this.storage.setAlarm(due);
        else await this.storage.deleteAlarm();
    }

    private entryExpiryReason(session: Session): string {
        return this.isScheduledFirstEntry(session) ? 'rise_fall_scheduled_entry_expired' : 'rise_fall_start_expired';
    }

    private initialSyncDeadline(session: Session, now = Date.now()): number | null {
        if (this.isScheduledFirstEntry(session)) {
            const due = Date.parse(session.scheduled_entry ?? '');
            const fallback = this.scheduledFallback(session);
            if (fallback && now >= fallback.starts) return fallback.ends;
            return Number.isFinite(due) ? due + INITIAL_SYNC_DEADLINE : Date.now();
        }
        if (this.signalLab) {
            const due = Date.parse(session.scheduled_entry ?? '');
            return Number.isFinite(due) ? due + INITIAL_SYNC_DEADLINE : Date.now();
        }
        const started = Date.parse((this.usesExactForceSync(session) && session.scheduled_entry) || session.created_at || '');
        if (!session.strategy_config.forceSync || session.trade_count !== 0 || !Number.isFinite(started)) return null;
        // Gold may need a full-duration quote when the next boundary would
        // violate the broker/admin floor. Keep the existing freshness budget
        // for the original Start, but don't treat that short boundary as a deadline.
        if (session.strategy_config.goldRiseFall === true && !this.usesExactForceSync(session)) return started + INITIAL_SYNC_DEADLINE;
        const period = session.duration_seconds * 1000;
        return Math.min(started + INITIAL_SYNC_DEADLINE, (Math.floor(started / period) + 1) * period);
    }

    private async advance(initial: Session) {
        const client = serviceClient();
        let session = initial;
        const ack = await this.storage.get<Acknowledgement>('ack');
        if (ack) {
            await this.persistAcknowledgement(session, ack);
            return;
        }

        const unsent = await this.storage.get<UnsentPurchase>('unsentPurchase');
        if (unsent) {
            // A temporary DB outage must not turn a known local denial into a
            // broker outcome-unknown receipt on the recovery alarm.
            await this.cancelUnsentPurchase(session, unsent);
            return;
        }

        const open = await this.openPosition(session);
        if (open) {
            const status = await this.contractStatus(session, open).catch(error => {
                throw Object.assign(new Error('Could not check Rise/Fall settlement.'), error, { settlement: true });
            });
            if (!status || !terminal(status) || status.profit == null || !Number.isFinite(status.profit)) {
                if (!open.expiry_time && status?.expiry_time) {
                    checked(await client.from('broker_contracts').update({ expiry_time: iso(status.expiry_time) })
                        .eq('id', open.id).eq('status', 'open'));
                }
                const expected = (Date.parse(open.purchase_time ?? '') || 0) + session.duration_seconds * 1_000;
                const due = status?.expiry_time ?? (Date.parse(open.expiry_time ?? '') || expected);
                await this.storage.setAlarm(Math.max(Date.now() + SETTLEMENT_RETRY_DELAY, due || Date.now() + RECOVERY_DELAY));
                return;
            }
            checked(await client.rpc(this.signalLab ? 'fn_settle_premium_signal_lab' : 'fn_settle_premium_rise_fall', {
                p_session_id: session.id, p_loginid: session.loginid, p_broker_contract_id: open.broker_contract_id,
                p_profit: status.profit, p_settled_at: iso(status.sell_time ?? Date.now()),
                p_payout: status.sell_price ?? Math.max(0, open.stake + status.profit),
                p_sold: status.status === 'sold',
                p_sell_price: status.sell_price,
            }));
            session = (await this.load(session.id))!;
        }

        const unresolved = checked(await client.from('trade_intents').select('id')
            .eq('session_id', session.id).in('status', ['pending', 'in_flight', 'unknown']).maybeSingle());
        if (unresolved) {
            // Concurrent Starts on the same account can produce identical
            // contracts. Without a correlated broker ID, never guess or rebuy.
            checked(await client.from('trade_intents').update({ status: 'unknown' }).eq('id', unresolved.id)
                .in('status', ['pending', 'in_flight']));
            await this.stop(session, 'buy_outcome_unknown');
            return;
        }
        if (!RUNNING.includes(session.status)) return;
        if (session.session_end && Date.parse(session.session_end) <= Date.now()) {
            await this.stop(session, 'session_end');
            return;
        }
        if (this.signalLab) {
            const due = Date.parse(session.scheduled_entry ?? '');
            if (!Number.isFinite(due)) {
                await this.stop(session, 'signal_lab_timing_missing');
                return;
            }
            const groupStop = await this.signalLabStopReason(session.id);
            if (groupStop) {
                await this.stop(session, groupStop);
                return;
            }
            if (Date.now() < due) {
                await this.storage.setAlarm(due);
                return;
            }
        }
        if (this.isScheduledFirstEntry(session)) {
            const due = Date.parse(session.scheduled_entry ?? '');
            if (!Number.isFinite(due)) {
                await this.stop(session, 'rise_fall_scheduled_entry_missing');
                return;
            }
            if (Date.now() < due) {
                await this.storage.setAlarm(due);
                return;
            }
        }
        const config = session.strategy_config;
        const versionedForceSync = this.usesExactForceSync(session);
        const exactForceSync = versionedForceSync && session.trade_count === 0;
        if (exactForceSync && session.scheduled_entry) {
            const due = Date.parse(session.scheduled_entry);
            if (Number.isFinite(due) && Date.now() < due) {
                await this.storage.setAlarm(due);
                return;
            }
        }
        const gold = !this.signalLab && config.goldRiseFall === true;
        const goldMin = gold ? goldMinimum((await getAppSettings(client))[GOLD_MIN_SETTING]) : null;
        if (gold && (session.symbol !== GOLD_SYMBOL || !['CALL', 'PUT'].includes(session.contract_type) ||
            goldMin === null || session.duration_seconds < goldMin)) {
            await this.stop(session, 'gold_duration_not_eligible');
            return;
        }
        const quoteStart = Date.now();
        const newForceLayer = this.signalLab && config.forceSync && config.signal_force_layer_v2 === true;
        const firstForceExpiry = this.signalForceFirstExpiry(session);
        let requestedForceExpiry = firstForceExpiry;
        let firstForceWireDeadline = firstForceExpiry === null ? null
            : firstForceExpiry - SIGNAL_LAB_MIN_SECONDS * SECOND_MS - SIGNAL_QUOTE_GUARD_MS;
        if (firstForceExpiry !== null && !signalQuoteLongEnough(firstForceExpiry, quoteStart)) {
            await this.deferSignalForceLayer(session, firstForceExpiry);
            return;
        }
        const scheduledFirst = this.isScheduledFirstEntry(session);
        const fallback = this.scheduledFallback(session);
        const fallbackActive = fallback !== null && quoteStart >= fallback.starts;
        const syncDeadline = this.initialSyncDeadline(session, quoteStart);
        const canSwitchToFallback = () => !!fallback && !fallbackActive &&
            Date.now() >= fallback.starts && Date.now() < fallback.ends;
        const stopOrSwitchPhase = async () => {
            if (firstForceExpiry !== null) await this.deferSignalForceLayer(session, firstForceExpiry);
            else if (exactForceSync && session.trade_count === 0) await this.deferExactFirstEntry(session);
            else if (canSwitchToFallback()) await this.rearmScheduledFallback(session);
            else await this.stop(session, this.entryExpiryReason(session));
        };
        if (syncDeadline !== null && Date.now() >= syncDeadline) {
            await stopOrSwitchPhase();
            return;
        }
        // A late first entry uses the end of its original candle, never a later
        // candle or a full-duration substitute. Gold retains its minimum term.
        const fallbackExpiry = fallbackActive ? fallback.ends : null;
        const fallbackWireDeadline = fallbackExpiry === null ? null : fallbackExpiry - (goldMin ?? 0) * SECOND_MS;
        if (fallbackWireDeadline !== null && Date.now() >= fallbackWireDeadline) {
            await this.stop(session, this.entryExpiryReason(session));
            return;
        }
        const creds = await this.credentials(session).catch(error => { throw entryFailure(error, 'rise_fall_link'); });
        const socket = deriv.connectAuthenticatedSocket({ ...creds, otpTimeoutMs: 8_000 });
        try {
            if (gold) {
                const broker = await socket.catch(error => { throw entryFailure(error, 'rise_fall_connection'); });
                const active = await deriv.sendDeriv(broker, { active_symbols: 'brief' })
                    .catch(error => { throw entryFailure(error, 'rise_fall_quote'); });
                if (!goldMarketIsOpen(active)) {
                    const hours = await deriv.sendDeriv(broker, { trading_times: 'today' }).then(goldTradingHours).catch(() => null);
                    const retry = nextGoldRecheck(hours, Date.now());
                    if (syncDeadline !== null) {
                        await this.stop(session, 'gold_market_closed');
                        return;
                    }
                    await client.from('bot_sessions').update({ last_error: 'gold_market_closed', next_check_at: iso(retry) })
                        .eq('id', session.id).eq('generation', session.generation).in('status', RUNNING);
                    await this.storage.setAlarm(retry);
                    return;
                }
                if (!this.goldProviderCatalog || Date.now() - this.goldProviderCatalog.at >= 15 * 60_000) {
                    const result = await deriv.sendDeriv(broker, { contracts_for: GOLD_SYMBOL })
                        .catch(error => { throw entryFailure(error, 'rise_fall_quote'); });
                    this.goldProviderCatalog = { at: Date.now(), catalog: goldCatalog(result) };
                }
                if (!goldDurationSupported(this.goldProviderCatalog.catalog, session.contract_type, config.duration, config.unit, goldMin!)) {
                    await this.stop(session, 'gold_duration_not_eligible');
                    return;
                }
            }
            const balance = await deriv.getBalance(creds, socket).catch(error => { throw entryFailure(error, 'rise_fall_connection'); });
            const state = await this.recoverMoneyManagement(session, balance);
            if (state.stopReason) {
                await this.stop(session, state.stopReason);
                return;
            }
            const stake = calculateNextStake(config, state.session, balance);
            if (!Number.isFinite(stake) || stake <= 0 || stake > balance) {
                await this.stop(session, 'invalid_or_unfunded_stake');
                return;
            }
            // Published timing still governs entry. Signal Lab never shortens a
            // member override or submits an aligned quote below its purchase floor.
            const forceSyncPeriod = config.duration * ({ s: 1, m: 60, h: 3600, d: 86400 }[config.unit]);
            const forceSyncAnchor = this.signalLab ? Date.parse(session.scheduled_entry!)
                : Date.parse((exactForceSync && session.scheduled_entry) || session.created_at || '');
            let exactWireDeadline: number | null = null;
            let alignExpiry = exactForceSync || (config.forceSync && !versionedForceSync && !newForceLayer &&
                (!this.signalLab || (!config.signal_duration_override &&
                    signalLabForceSyncCanAlign(forceSyncPeriod, forceSyncAnchor, Date.now()))));
            const baseParams = {
                symbol: session.symbol, contract_type: session.contract_type, currency: session.currency, amount: stake,
                basis: 'stake',
                ...(gold ? { gold_rise_fall: true, gold_min_seconds: goldMin } : {}),
            };
            const fixedParams = { ...baseParams, duration: config.duration, duration_unit: config.unit };
            const alignedParams = {
                ...baseParams, force_sync_period_seconds: forceSyncPeriod,
                ...(exactForceSync ? { force_sync_exact: true, force_sync_daily: config.unit === 'd' } : {}),
                ...(syncDeadline === null ? {} : { force_sync_start_ms: forceSyncAnchor }),
            };
            let quote: Awaited<ReturnType<typeof deriv.getProposal>>;
            try {
                try {
                    const exactExpiry = firstForceExpiry ?? fallbackExpiry;
                    quote = await deriv.getProposal(creds, exactExpiry !== null
                        ? { ...baseParams, date_expiry: exactExpiry / SECOND_MS }
                        : alignExpiry ? alignedParams : fixedParams, socket);
                } catch (error) {
                    const failure = error as { derivCode?: string; derivField?: string; syncWindowTooShort?: boolean; brokerRateLimited?: boolean };
                    if (firstForceExpiry !== null && config.unit === 'd' && !failure.brokerRateLimited &&
                        failure.derivCode === 'ContractBuyValidationError' &&
                        ['date_expiry', 'expiry_time'].includes(failure.derivField ?? '') &&
                        signalQuoteLongEnough(firstForceExpiry - SECOND_MS, Date.now()) &&
                        (syncDeadline === null || Date.now() < syncDeadline)) {
                        // Deriv can represent a daily expiry at 23:59:59 UTC
                        // rather than the 00:00:00 UTC candle boundary.
                        requestedForceExpiry = firstForceExpiry - SECOND_MS;
                        firstForceWireDeadline = requestedForceExpiry - SIGNAL_LAB_MIN_SECONDS * SECOND_MS - SIGNAL_QUOTE_GUARD_MS;
                        quote = await deriv.getProposal(creds, { ...baseParams, date_expiry: requestedForceExpiry / SECOND_MS }, socket);
                    } else {
                        if (exactForceSync || !(this.signalLab || gold) || !alignExpiry || failure.brokerRateLimited ||
                            !(failure.derivCode === 'ForceSyncExpiryPassed' || failure.syncWindowTooShort ||
                                (failure.derivCode === 'ContractBuyValidationError' && failure.derivField === 'duration'))) throw error;
                        alignExpiry = false;
                        quote = await deriv.getProposal(creds, fixedParams, socket);
                    }
                }
                const expiry = quote.expiry_time ?? quote.target_expiry_time;
                if (exactForceSync) {
                    const confirmed = quote.expiry_time;
                    const boundary = quote.target_expiry_time;
                    const millis = forceSyncPeriod * SECOND_MS;
                    if (typeof boundary !== 'number' || !Number.isSafeInteger(boundary) || boundary % millis !== 0 ||
                        (syncDeadline !== null && boundary !== (Math.floor(forceSyncAnchor / millis) + 1) * millis) ||
                        typeof confirmed !== 'number' || !(confirmed === boundary ||
                            (config.unit === 'd' && confirmed === boundary - SECOND_MS)) ||
                        confirmed - Date.now() <= 3 * SECOND_MS) {
                        await this.deferExactFirstEntry(session);
                        return;
                    }
                    exactWireDeadline = confirmed - SECOND_MS;
                }
                if (firstForceExpiry !== null &&
                    (quote.expiry_time !== requestedForceExpiry || !signalQuoteLongEnough(quote.expiry_time, Date.now()))) {
                    await this.deferSignalForceLayer(session, firstForceExpiry);
                    return;
                }
                const alignmentTooShort = alignExpiry && (
                    (this.signalLab && !signalQuoteLongEnough(expiry, Date.now())) ||
                    (gold && !exactForceSync && (!Number.isFinite(expiry) || Number(expiry) - Date.now() < (goldMin ?? 300) * 1000 + 3_000))
                );
                if (alignmentTooShort) {
                    alignExpiry = false;
                    quote = await deriv.getProposal(creds, fixedParams, socket);
                }
            } catch (error) {
                const failedQuote = error as { derivCode?: string; derivField?: string; brokerRateLimited?: boolean;
                    proposalExpiryMismatch?: boolean; syncWindowTooShort?: boolean };
                const expiryRejected = failedQuote?.proposalExpiryMismatch === true ||
                    failedQuote?.syncWindowTooShort === true || failedQuote?.derivCode === 'ForceSyncExpiryPassed' ||
                    (Boolean(failedQuote?.derivCode) &&
                        ['duration','duration_unit','date_expiry','expiry_time'].includes(failedQuote?.derivField ?? ''));
                if (exactForceSync && expiryRejected && !failedQuote.brokerRateLimited) {
                    await this.deferExactFirstEntry(session);
                    return;
                }
                if (firstForceExpiry !== null && expiryRejected && !failedQuote.brokerRateLimited) {
                    await this.deferSignalForceLayer(session, firstForceExpiry);
                    return;
                }
                if (error && typeof error === 'object' && 'derivCode' in error && error.derivCode &&
                    !('brokerRateLimited' in error)) {
                    const code = typeof error.derivCode === 'string' && /^[a-z0-9_]{1,80}$/i.test(error.derivCode)
                        ? error.derivCode : undefined;
                    const windowMissed = alignExpiry && (code === 'ForceSyncExpiryPassed' ||
                        ('syncWindowTooShort' in error && error.syncWindowTooShort === true));
                    console.warn('Rise/Fall proposal rejected before purchase', {
                        code, reason: windowMissed ? 'sync_window' : 'quote_rejected',
                    });
                    await this.stop(session, fallbackActive ? 'rise_fall_sync_rejected'
                        : windowMissed ? 'rise_fall_start_expired'
                        : alignExpiry ? 'rise_fall_sync_rejected' : 'rise_fall_quote_rejected');
                    return;
                }
                throw entryFailure(error, 'rise_fall_quote');
            }
            if (syncDeadline !== null && Date.now() >= syncDeadline) {
                await stopOrSwitchPhase();
                return;
            }
            if (exactWireDeadline !== null && Date.now() >= exactWireDeadline) {
                await this.deferExactFirstEntry(session);
                return;
            }
            if (fallbackWireDeadline !== null && Date.now() >= fallbackWireDeadline) {
                await this.stop(session, this.entryExpiryReason(session));
                return;
            }
            if (firstForceExpiry !== null && firstForceWireDeadline !== null && Date.now() >= firstForceWireDeadline) {
                await this.deferSignalForceLayer(session, firstForceExpiry);
                return;
            }
            if (!quote.id || quote.ask_price == null || quote.ask_price > stake) {
                await this.stop(session, 'invalid_deriv_quote');
                return;
            }
            // Durable recovery wake is installed before any claimed dispatch.
            await this.storage.setAlarm(Date.now() + RECOVERY_DELAY);
            const intent = checked(await client.rpc(this.signalLab ? 'fn_claim_premium_signal_lab_purchase' : 'fn_claim_premium_rise_fall_purchase', {
                p_session_id: session.id, p_expected_generation: session.generation,
                p_expected_trade_count: session.trade_count, p_stake: stake, p_proposal_id: quote.id,
                ...(scheduledFirst ? { p_scheduled_fallback: fallbackActive } : {}),
            }));
            if (!intent?.id) {
                if (canSwitchToFallback()) await this.rearmScheduledFallback(session);
                else {
                    await this.stop(session, scheduledFirst && syncDeadline !== null && Date.now() >= syncDeadline
                        ? this.entryExpiryReason(session) : 'purchase_control_or_limit');
                    await this.storage.deleteAlarm();
                }
                return;
            }
            checked(await client.from('bot_sessions').update({ current_stake: stake, last_error: null })
                .eq('id', session.id).eq('generation', session.generation));
            let purchase: BrokerPurchase;
            try {
                purchase = await deriv.buyContract(creds, {
                    proposal_id: quote.id,
                    max_price: stake,
                    authorize: async () => {
                        const authorization = await authorizePurchase(client, {
                            userId: session.user_id, engine: this.signalLab ? 'signal_lab' : 'rise_fall',
                            sessionId: session.id, generation: session.generation,
                        });
                        if (authorization.reason) return authorization;
                        if (exactWireDeadline !== null) {
                            const deadline = Math.min(syncDeadline ?? Infinity, exactWireDeadline);
                            if (Date.now() >= deadline) return { reason: 'rise_fall_exact_sync_requote' };
                            return { expiresAt: Math.min(authorization.expiresAt ?? Infinity, deadline) };
                        }
                        if (syncDeadline !== null && Date.now() >= syncDeadline) {
                            return { reason: firstForceExpiry !== null ? 'signal_force_sync_requote'
                                : canSwitchToFallback() ? 'scheduled_fallback_requote' : 'start_expired' };
                        }
                        if (fallbackWireDeadline !== null && Date.now() >= fallbackWireDeadline) return { reason: 'start_expired' };
                        if (firstForceWireDeadline !== null) {
                            if (Date.now() >= firstForceWireDeadline) return { reason: 'signal_force_sync_requote' };
                            return { expiresAt: Math.min(authorization.expiresAt ?? Infinity, firstForceWireDeadline, syncDeadline ?? Infinity) };
                        }
                        if (this.signalLab && alignExpiry &&
                            !signalQuoteLongEnough(quote.expiry_time ?? quote.target_expiry_time, Date.now())) {
                            return { reason: 'requote' };
                        }
                        if (scheduledFirst && syncDeadline !== null && authorization.expiresAt != null) {
                            return { expiresAt: Math.min(authorization.expiresAt, fallbackWireDeadline ?? syncDeadline) };
                        }
                        return authorization;
                    },
                }, socket);
            } catch (error) {
                const authorization = (error as { purchaseAuthorization?: string })?.purchaseAuthorization;
                if (authorization) {
                    const forceWireExpired = authorization === 'expired' && firstForceWireDeadline !== null &&
                        Date.now() >= Math.min(firstForceWireDeadline, syncDeadline ?? Infinity);
                    const exactWireExpired = authorization === 'expired' && exactWireDeadline !== null &&
                        Date.now() >= Math.min(exactWireDeadline, syncDeadline ?? Infinity);
                    const reason = forceWireExpired ? 'signal_force_sync_requote'
                        : exactWireExpired ? 'rise_fall_exact_sync_requote'
                        : authorization === 'expired' && scheduledFirst &&
                            syncDeadline !== null && Date.now() >= (fallbackWireDeadline ?? syncDeadline)
                            ? canSwitchToFallback() ? 'scheduled_fallback_requote' : 'start_expired'
                            : authorization;
                    const unsent = { intentId: intent.id, reason };
                    await this.storage.put('unsentPurchase', unsent);
                    await this.cancelUnsentPurchase(session, unsent);
                    return;
                }
                if (error && typeof error === 'object' && 'derivCode' in error && error.derivCode) {
                    checked(await client.from('trade_intents').update({ status: 'rejected', resolved_at: iso(Date.now()) }).eq('id', intent.id));
                    await this.stop(session, 'deriv_buy_rejected');
                    await this.storage.deleteAlarm();
                    return;
                }
                throw error;
            }
            if (purchase.contract_id == null) throw new Error('Purchase outcome unconfirmed.');
            const acknowledgement = { intentId: intent.id, purchase, quotedExpiry: quote.expiry_time ?? quote.target_expiry_time ?? firstForceExpiry ?? fallbackExpiry };
            await this.storage.put('ack', acknowledgement);
            await this.persistAcknowledgement(session, acknowledgement);
        } finally {
            try { (await socket).close(); } catch { /* socket already closed */ }
        }
    }

    private async recoverMoneyManagement(session: Session, balance: number) {
        const checkpoint = await this.storage.get<{ at: number; session: SessionState; stopReason: string | null }>('money');
        let state = checkpoint ?? { at: 0, session: createTradingLabSession(Number(session.base_stake)), stopReason: null };
        if (state.at === session.trade_count) return state;
        // The durable session normally needs only the current settlement.
        // History is used only if a previous settlement committed before its
        // money-management checkpoint could be saved.
        const results = checked(await serviceClient().from('trade_settlements').select('profit')
            .eq('session_id', session.id).eq('loginid', session.loginid).order('created_at').order('id')
            .range(state.at, session.trade_count - 1));
        if (results.length !== session.trade_count - state.at) throw new Error('Settlement history is incomplete.');
        for (const result of results) {
            const update = processTradeResult(Number(result.profit), session.strategy_config, state.session, balance);
            state = { at: state.at + 1, session: update.session, stopReason: update.stopReason };
        }
        await this.storage.put('money', state);
        return state;
    }
}


export class SignalLabSession extends RiseFallSession {
    protected get signalLab() { return true; }
}

import { premiumRequest } from './api';
import { supabase } from '@/utils/supabase/client';
import { isVerifiedPremiumDerivAccount, premiumDerivKey } from './deriv-session-storage';
import { finite, JournalMode, JournalTrade, tradeKey } from './trading-journal-data';

export const JOURNAL_ARCHIVE_CHANGED = 'premium-trading-journal-changed';
const archiveKey = (profile: string) => `premium.journal.v1:${profile}`;
const pending = new Map<string, JournalTrade>();
const observed = new Map<string, string>();
let flushing = false;
let syncQueued = false;
let syncing = false;
let scheduledProfile: string | null = null;
const syncKey = (profile: string) => `${archiveKey(profile)}:synced`;
const fingerprint = (t: JournalTrade) =>
    JSON.stringify([t.settledAt,t.profit,t.entry,t.exit,t.session,t.recovery,t.stake,t.currency,t.symbol,t.duration,t.contractType]);
const readSyncState = (profile: string): Record<string, string> => {
    try { return JSON.parse(localStorage.getItem(syncKey(profile)) ?? '{}') ?? {}; }
    catch { return {}; }
};
export function scheduleJournalSync(profile: string) {
    scheduledProfile = profile;
    if (syncQueued || syncing) return;
    syncQueued = true;
    queueMicrotask(() => void syncArchive());
}
async function syncArchive() {
    syncQueued = false;
    const profile = scheduledProfile;
    scheduledProfile = null;
    if (!profile || syncing) return;
    syncing = true;
    try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user.id !== profile) return;
        const synced = readSyncState(profile);
        const unsynced = readJournalArchive(profile).filter(t => t.settledAt &&
            synced[tradeKey(t)] !== fingerprint(t));
        const batch = unsynced.slice(0, 25);
        if (!batch.length) return;
        const response = await premiumRequest<{ accepted: string[] }>('/trading-journal', {
            method: 'POST', body: { trades: batch }, sessionToken: session.access_token,
        });
        if (!response.ok || !response.data?.accepted?.length) return;
        const accepted = new Set(response.data.accepted);
        for (const t of batch) if (accepted.has(tradeKey(t))) synced[tradeKey(t)] = fingerprint(t);
        localStorage.setItem(syncKey(profile), JSON.stringify(Object.fromEntries(Object.entries(synced).slice(-5000))));

    } catch { /* Offline or not authorized: keep the device copy for a later retry. */ }
    finally {
        syncing = false;
        if (scheduledProfile) scheduleJournalSync(scheduledProfile);
    }
}

const str = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, 90) : null;
const time = (v: unknown) => {
    if (typeof v !== 'number' && typeof v !== 'string') return null;
    const num = Number(v);
    const ms = Number.isFinite(num) ? (num < 1e12 ? num * 1000 : num) : Date.parse(String(v).replace(/ GMT$/, ' GMT'));
    return Number.isFinite(ms) && ms > 0 && ms < 8640000000000000 ? new Date(ms).toISOString() : null;
};

export function readJournalArchive(profile: string): JournalTrade[] {
    try {
        const value: unknown = JSON.parse(localStorage.getItem(archiveKey(profile)) ?? '[]');
        return Array.isArray(value) ? value.filter(t => t && t.source === 'Browser' && t.account && t.purchasedAt &&
            (t.mode === 'real' || t.mode === 'demo')) : [];
    } catch { return []; }
}

function mergeBrowser(current: JournalTrade | undefined, next: JournalTrade) {
    if (!current) return next;
    if (current.settledAt && !next.settledAt) return current;
    return {
        ...next, entry: next.entry ?? current.entry, exit: next.exit ?? current.exit,
        session: next.session ?? current.session, duration: next.duration ?? current.duration,
        recovery: next.recovery ?? current.recovery, stake: next.stake ?? current.stake,
        purchasedAt: current.purchasedAt, profit: next.profit ?? current.profit,
    };
}

export function writeJournalArchive(profile: string, trades: JournalTrade[]) {
    if (!trades.length) return;
    const rows = new Map(readJournalArchive(profile).map(t => [tradeKey(t), t]));
    for (const trade of trades) rows.set(tradeKey(trade), mergeBrowser(rows.get(tradeKey(trade)), trade));
    try {
        localStorage.setItem(archiveKey(profile), JSON.stringify([...rows.values()].sort((a, b) =>
            b.purchasedAt.localeCompare(a.purchasedAt)).slice(0, 5000)));
        window.dispatchEvent(new Event(JOURNAL_ARCHIVE_CHANGED));
        if (trades.some(t => t.settledAt)) scheduleJournalSync(profile);
    } catch { /* Journal storage unavailable; never block the trading loop. */ }
}

export function toBrowserJournalTrade(data: Record<string, unknown>, account: string, mode: JournalMode,
    _completed: boolean, runId?: string | null): JournalTrade | null {
    const contractId = str(data.contract_id);
    const contractType = str(data.contract_type);
    const purchasedAt = time(data.purchase_time ?? data.date_start);
    if (!contractId || !contractType || !purchasedAt || !account) return null;
    const status = String(data.status ?? '').toLowerCase();
    const completed = ['won', 'lost', 'sold', 'cancelled', 'canceled', 'refunded'].includes(status) ||
        (Number(data.is_sold) === 1 && finite(data.profit) !== null);
    // An expired/settleable position can still have only indicative P/L.
    // Only terminal broker data can update the journal totals.
    const transaction = data.transaction_ids as { sell?: unknown } | undefined;
    const settledAt = completed
        ? time(data.sell_time) ?? time(data.exit_tick_time) ??
            (['won', 'lost'].includes(status) ? time(data.date_expiry) : null) ??
            (transaction?.sell ? time(data.date_settlement) : null)
        : null;
    const recovery = finite(data.recovery_round ?? data.recovery_level);
    const durationValue = finite(data.duration);
    const durationUnit = String(data.duration_unit ?? '');
    return {
        id: contractId, account, mode, contractId, contractType,
        symbol: str(data.underlying_symbol ?? data.underlying ?? data.symbol) ?? '',
        currency: str(data.currency) ?? '', purchasedAt, stake: finite(data.buy_price),
        settledAt,
        profit: completed ? finite(data.profit) : null, source: 'Browser', session: runId || str(data.run_id),
        entry: str(data.entry_tick_display_value ?? data.entry_spot_display_value ?? data.entry_spot ?? data.entry_tick),
        exit: completed ? str(data.exit_tick_display_value ?? data.exit_spot_display_value ?? data.exit_spot ?? data.exit_tick) : null,
        recovery: recovery !== null && recovery > 0 && Number.isInteger(recovery) ? recovery : null,
        action: null, duration: durationValue !== null && durationValue > 0 && /^[tsmhd]$/.test(durationUnit)
            ? `${durationValue}${durationUnit}` : null,
    };
}

/** Complete an existing journal row only from a matching raw broker snapshot. */
export function resolveLiveJournalSettlement(data: Record<string, unknown>, known: JournalTrade): JournalTrade | null {
    if (String(data.contract_id) !== known.contractId) return null;
    if (data.loginid && String(data.loginid).toUpperCase() !== known.account.toUpperCase()) return null;
    const settled = toBrowserJournalTrade({
        ...data,
        contract_type: data.contract_type ?? known.contractType,
        purchase_time: known.purchasedAt,
    }, known.account, known.mode, false);
    if (!settled?.settledAt || settled.profit === null ||
        Date.parse(settled.settledAt) < Date.parse(known.purchasedAt)) return null;
    return { ...known, source: 'Browser', settledAt: settled.settledAt, profit: settled.profit,
        currency: settled.currency || known.currency, entry: settled.entry ?? known.entry, exit: settled.exit ?? known.exit };
}

export function recordBrowserJournalTrade(data: Record<string, unknown>, account: string,
    mode: JournalMode, completed: boolean, runId?: string | null) {
    const token = localStorage.getItem(premiumDerivKey('authToken'));
    if (!isVerifiedPremiumDerivAccount(token, account)) return;
    const trade = toBrowserJournalTrade(data, account.toUpperCase(), mode, completed, runId);
    if (!trade) return;
    const key = tradeKey(trade);
    const signature = fingerprint(trade);
    if (observed.get(key) === signature) return;
    observed.delete(key);
    observed.set(key, signature);
    if (observed.size > 2000) observed.delete(observed.keys().next().value ?? '');
    pending.set(key, mergeBrowser(pending.get(key), trade));
    if (flushing) return;
    flushing = true;
    void (async () => {
        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (session?.user.id && localStorage.getItem(premiumDerivKey('authToken')) === token) {
                writeJournalArchive(session.user.id, [...pending.values()].filter(t =>
                    isVerifiedPremiumDerivAccount(token, t.account)));
            }
        } catch { /* No trusted profile; do not write under another member. */ }
        finally { pending.clear(); flushing = false; }
    })();
}

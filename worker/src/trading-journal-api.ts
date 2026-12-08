import { consumeRateLimit, getUserFromRequest, serviceClient } from '../../api/_premium_handlers/_prem.js';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/;
const PAGE = 200;
const terminal = new Set(['completed', 'stopped', 'failed', 'cancelled', 'expired']);
const workspace = (strategy: string | null | undefined) =>
    strategy === 'signal_lab_rise_fall' ? 'Signal Lab'
        : strategy === 'rise_fall_settlement' ? 'Trading Lab' : null;
const messages: Record<string, string> = {
    stop_loss: 'Stop-loss reached', take_profit: 'Take-profit reached', trade_limit: 'Trade limit reached',
    max_trades: 'Trade limit reached', manual_stop: 'Stopped by the member', manual_sale: 'Closed after resale',
    purchase_control_or_limit: 'Next trade blocked by a permission or limit',
};
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
} });

type DayRange = { from: string; until: string };
type DeletedDay = DayRange & { mode: 'real' | 'demo'; account: string; family: string };
type JournalBatch = { action: null | 'hide' | 'restore'; trades: unknown[] } | { action: 'delete_day'; rule: DeletedDay };

async function readBatch(request: Request): Promise<JournalBatch> {
    const reader = request.body?.getReader();
    if (!reader) throw new Error('Missing body');
    const decoder = new TextDecoder();
    let bytes = 0, raw = '';
    try {
        for (;;) {
            const next = await reader.read();
            if (next.done) break;
            bytes += next.value.length;
            if (bytes > 24000) throw new Error('Body too large');
            raw += decoder.decode(next.value, { stream: true });
        }
        const body = JSON.parse(raw + decoder.decode());
        const action = body?.action ?? null;
        if (action === 'delete_day') {
            const rule = deletedDayRule(body.rule);
            if (!rule) throw new Error('Invalid day rule');
            return { action, rule };
        }
        if ((action !== null && action !== 'hide' && action !== 'restore') || !Array.isArray(body?.trades) ||
            body.trades.length < 1 || body.trades.length > (action ? 100 : 25)) throw new Error('Invalid batch');
        return { action, trades: body.trades };
    } finally { await reader.cancel().catch(() => undefined); }
}
const numeric = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12 ? v : null;
const price = (v: unknown) => typeof v === 'string' && /^-?\d{1,15}(?:\.\d{1,15})?$/.test(v) ? v : null;
const short = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9_:. -]{1,90}$/.test(v) ? v : null;
const iso = (v: unknown): v is string => typeof v === 'string' && ISO.test(v) && Number.isFinite(Date.parse(v));
const browserPrefix = 'premium-journal-browser-v1:';
const visibilityPrefix = 'premium-journal-hidden-v1:';
const deletedDayPrefix = 'premium-journal-deleted-day-v1:';

function dayRange(from: unknown, until: unknown): DayRange | null {
    // The client converts local date boundaries to UTC. DST can make a civil day 23–25 hours.
    if (!iso(from) || !iso(until)) return null;
    const start = Date.parse(from), end = Date.parse(until);
    const canonicalFrom = new Date(start).toISOString(), canonicalUntil = new Date(end).toISOString();
    const hasSubmillis = (value: string) => /\.\d{3}\d*[1-9]\d*(?:Z|\+00:00)$/.test(value);
    if (from.slice(0, 19) !== canonicalFrom.slice(0, 19) || until.slice(0, 19) !== canonicalUntil.slice(0, 19) ||
        hasSubmillis(from) || hasSubmillis(until) ||
        end - start < 23 * 3600000 || end - start > 25 * 3600000) return null;
    return { from: canonicalFrom, until: canonicalUntil };
}

function deletedDayRule(value: unknown): DeletedDay | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { from, until, mode, account, family } = value as Record<string, unknown>;
    const range = dayRange(from, until);
    if (!range || (mode !== 'real' && mode !== 'demo') ||
        typeof account !== 'string' || !/^(?:[A-Z0-9]{6,20})?$/i.test(account) ||
        typeof family !== 'string' || family.length > 100 || family !== family.trim() ||
        /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(family)) return null;
    return { ...range, mode, account: account.toUpperCase(), family };
}

async function journalId(owner: string, account: string, contract: string, purpose: 'browser' | 'hidden' | 'deleted-day') {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',
        new TextEncoder().encode(`premium-${purpose}-journal:${owner}:${account}:${contract}`)));
    digest[6] = (digest[6] & 15) | 80;
    digest[8] = (digest[8] & 63) | 128;
    const hex = Array.from(digest.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    return hex.replace(/^(........)(....)(....)(....)(............)$/, '$1-$2-$3-$4-$5');
}

async function saveVisibility(client: ReturnType<typeof serviceClient>, userId: string, action: string, trades: unknown[]) {
    const keys = new Map<string, string>();
    for (const entry of trades) {
        if (!entry || typeof entry !== 'object') continue;
        const { account, contractId } = entry as Record<string, unknown>;
        if (typeof account !== 'string' || !/^[A-Z0-9]{6,20}$/i.test(account) ||
            typeof contractId !== 'string' || !/^\d{1,24}$/.test(contractId)) continue;
        const upperAccount = account.toUpperCase();
        keys.set(`${upperAccount}:${contractId}`, await journalId(userId, upperAccount, contractId, 'hidden'));
    }
    if (!keys.size) return reply({ error: 'No valid journal records selected.' }, 400);
    if (action === 'hide') {
        // These rows are private display preferences; no source journal row or contract is edited.
        const records = [...keys].map(([key, id]) => ({
            id, user_id: userId, broker_contract_id: null, notes: visibilityPrefix + key,
            mode: 'supervised',
        }));
        const saved = await client.from('journal_entries').upsert(records, { onConflict: 'id' });
        if (saved.error) return reply({ error: 'Could not hide the selected records.' }, 503);
    } else {
        const removed = await client.from('journal_entries').delete().eq('user_id', userId)
            .is('broker_contract_id', null).like('notes', `${visibilityPrefix}%`).in('id', [...keys.values()]);
        if (removed.error) return reply({ error: 'Could not restore the selected records.' }, 503);
    }
    return reply({ accepted: [...keys.keys()] });
}

async function readVisibility(client: ReturnType<typeof serviceClient>, userId: string) {
    const hidden: string[] = [];
    for (let offset = 0; offset < 10000; offset += 1000) {
        const result = await client.from('journal_entries').select('notes')
            .eq('user_id', userId).is('broker_contract_id', null).like('notes', `${visibilityPrefix}%`)
            .order('id').range(offset, offset + 999);
        if (result.error) return { error: true, hidden: [] as string[] };
        const rows = result.data ?? [];
        for (const row of rows) if (typeof row.notes === 'string') hidden.push(row.notes.slice(visibilityPrefix.length));
        if (rows.length < 1000) break;
    }
    return { error: false, hidden };
}

async function readDeletedDays(client: ReturnType<typeof serviceClient>, userId: string) {
    const deletedDays: DeletedDay[] = [];
    for (let offset = 0; ; offset += 1000) {
        const result = await client.from('journal_entries').select('notes')
            .eq('user_id', userId).is('broker_contract_id', null).like('notes', `${deletedDayPrefix}%`)
            .order('id').range(offset, offset + 999);
        if (result.error) return { error: true, deletedDays: [] as DeletedDay[] };
        const rows = result.data ?? [];
        for (const row of rows) {
            if (typeof row.notes !== 'string' || !row.notes.startsWith(deletedDayPrefix)) continue;
            try {
                const rule = deletedDayRule(JSON.parse(row.notes.slice(deletedDayPrefix.length)));
                if (rule) deletedDays.push(rule);
            } catch { /* malformed notes are not deletion rules */ }
        }
        if (rows.length < 1000) break;
    }
    return { error: false, deletedDays };
}

async function saveDeletedDay(client: ReturnType<typeof serviceClient>, userId: string, rule: DeletedDay) {
    const identity = JSON.stringify(rule);
    const id = await journalId(userId, '', identity, 'deleted-day');
    const saved = await client.from('journal_entries').upsert([{
        id, user_id: userId, broker_contract_id: null, notes: deletedDayPrefix + identity, mode: 'supervised',
    }], { onConflict: 'id', ignoreDuplicates: true });
    if (saved.error) return reply({ error: 'Could not delete the selected journal day.' }, 503);
    return reply({ deletedDay: rule });
}

async function saveBrowserTrades(request: Request, client: ReturnType<typeof serviceClient>, userId: string) {
    let batch;
    try { batch = await readBatch(request); } catch { return reply({ error: 'Invalid journal batch.' }, 400); }
    if (batch.action === 'delete_day') return saveDeletedDay(client, userId, batch.rule);
    if (batch.action) return saveVisibility(client, userId, batch.action, batch.trades);
    const { data: owned, error: ownerError } = await client.from('premium_deriv_identity_accounts')
        .select('account_id').eq('user_id', userId);
    if (ownerError) return reply({ error: 'Could not verify your Deriv identity.' }, 503);
    const accounts = new Set((owned ?? []).map(a => String(a.account_id).toUpperCase()));
    const { data: linked, error } = await client.from('deriv_connections').select('loginid,is_virtual')
        .eq('user_id', userId);
    if (error) return reply({ error: 'Could not verify account types.' }, 503);
    const modeByAccount = new Map((linked ?? []).map(a => [String(a.loginid).toUpperCase(), a.is_virtual ? 'demo' : 'real']));
    const rows = new Map();
    for (const trade of batch.trades) {
        if (!trade || typeof trade !== 'object' || Array.isArray(trade)) continue;
        const t = trade as Record<string, unknown>;
        const account = String(t.account ?? '').toUpperCase();
        if (!accounts.has(account) || typeof t.contractId !== 'string' || !/^\d{1,24}$/.test(t.contractId) ||
            !iso(t.purchasedAt) || !iso(t.settledAt) || Date.parse(t.settledAt) < Date.parse(t.purchasedAt) ||
            Date.parse(t.settledAt) > Date.now() + 60_000 || (t.mode !== 'real' && t.mode !== 'demo') || !short(t.contractType)) continue;
        const mode = modeByAccount.get(account) ?? (/^VRTC?\d+$/i.test(account) ? 'demo' : t.mode);
        if (mode !== t.mode) continue;
        const id = await journalId(userId, account, t.contractId, 'browser');
        const recovery = numeric(t.recovery);
        const stake = numeric(t.stake);
        rows.set(id, {
            id, user_id: userId, loginid: account, broker_contract_id: t.contractId, contract_type: short(t.contractType),
            symbol: short(t.symbol), currency: short(t.currency), purchased_at: t.purchasedAt, settled_at: t.settledAt,
            duration_label: short(t.duration), stake: stake != null && stake >= 0 ? stake : null, profit: numeric(t.profit),
            mode: 'supervised', notes: browserPrefix + JSON.stringify({ mode, run: short(t.session),
                entry: price(t.entry), exit: price(t.exit), recovery: recovery && Number.isInteger(recovery) && recovery > 0 ? recovery : null }),
        });
    }
    if (rows.size) {
        const { error: writeError } = await client.from('journal_entries').upsert([...rows.values()], { onConflict: 'id' });
        if (writeError) return reply({ error: 'Could not sync browser journal history.' }, 503);
    }
    return reply({ accepted: [...rows.values()].map(row => `${row.loginid}:${row.broker_contract_id}`) });
}

export async function handleTradingJournal(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return reply({ error: 'Origin not allowed.' }, 403);
    if (!['GET', 'POST'].includes(request.method)) return reply({ error: 'Method not allowed.' }, 405);
    const auth = { headers: {
        authorization: request.headers.get('Authorization') ?? '',
        'x-forwarded-for': request.headers.get('CF-Connecting-IP') ?? 'unknown',
    } };
    const user = await getUserFromRequest(auth);
    if (!user) return reply({ error: 'Authentication required.' }, 401);
    const before = url.searchParams.get('before');
    const beforeId = url.searchParams.get('before_id');
    if ((before === null) !== (beforeId === null) || (before && (!ISO.test(before) || !Number.isFinite(Date.parse(before)))) ||
        (beforeId !== null && !UUID.test(beforeId)) || before === '') return reply({ error: 'Invalid history cursor.' }, 400);
    if (!consumeRateLimit(auth, `premium:trading-journal:${request.method}:${user.id}`, 45, 60_000).allowed) {
        return reply({ error: 'Too many requests.' }, 429);
    }
    const client = serviceClient();
    const membership = await client.rpc('fn_has_active_subscription', { p_user_id: user.id });
    if (membership.error) return reply({ error: 'Premium access could not be verified.' }, 503);
    if (membership.data !== true) return reply({ error: 'Active Premium membership required.' }, 403);
    if (request.method === 'POST') return saveBrowserTrades(request, client, user.id);

    const from = url.searchParams.get('from'), until = url.searchParams.get('until');
    const day = dayRange(from, until);
    if ((from !== null || until !== null) && (!day || url.searchParams.getAll('from').length !== 1 ||
        url.searchParams.getAll('until').length !== 1)) return reply({ error: 'Invalid journal day.' }, 400);

    let query = client.from('journal_entries').select(
        'id,session_id,loginid,broker_contract_id,symbol,contract_type,duration_label,stake,profit,currency,purchased_at,settled_at,created_at,mode,notes'
    ).eq('user_id', user.id).eq('is_deleted', false).not('broker_contract_id', 'is', null).not('purchased_at', 'is', null)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(PAGE + 1);
    const cursorFilter = before && beforeId ? `created_at.lt.${before},and(created_at.eq.${before},id.lt.${beforeId})` : null;
    const dateFilter = day ? `and(purchased_at.gte.${day.from},purchased_at.lt.${day.until}),and(settled_at.gte.${day.from},settled_at.lt.${day.until})` : null;
    if (cursorFilter && dateFilter) query = query.or(`and(or(${dateFilter}),or(${cursorFilter}))`);
    else if (dateFilter || cursorFilter) query = query.or((dateFilter || cursorFilter)!);
    const openQuery = () => {
        let q = client.from('broker_contracts')
            .select('id,session_id,loginid,broker_contract_id,symbol,contract_type,stake,purchase_time,bot_sessions!inner(user_id,is_virtual,currency,status,stop_reason,duration_seconds,strategy_key)')
            .eq('user_id', user.id).eq('bot_sessions.user_id', user.id).eq('status', 'open')
            .order('purchase_time', { ascending: false }).order('id', { ascending: false });
        if (day) q = q.gte('purchase_time', day.from).lt('purchase_time', day.until);
        return q;
    };
    const readOpen = async () => {
        if (before) return { data: [], error: null };
        if (!day) return openQuery().limit(200);
        // Day expansion must include all verified positions in range, not just the general overview cap.
        const data = [];
        for (let offset = 0; ; offset += 200) {
            const page = await openQuery().range(offset, offset + 199);
            if (page.error) return page;
            data.push(...(page.data ?? []));
            if ((page.data?.length ?? 0) < 200) return { data, error: null };
        }
    };
    const includePreferences = !before && !day;
    const [history, accounts, open, visibility, deletions] = await Promise.all([
        query,
        client.from('deriv_connections').select('loginid,is_virtual').eq('user_id', user.id),
        readOpen(),
        includePreferences ? readVisibility(client, user.id) : Promise.resolve({ error: false, hidden: [] as string[] }),
        includePreferences ? readDeletedDays(client, user.id) : Promise.resolve({ error: false, deletedDays: [] as DeletedDay[] }),
    ]);
    if (history.error || accounts.error || open.error || visibility.error || deletions.error) return reply({ error: 'Could not load your journal history.' }, 503);
    const records = (history.data ?? []).slice(0, PAGE);
    const sessionIds = [...new Set(records.flatMap(row => row.session_id ? [row.session_id] : []))];
    const states = sessionIds.length ? await client.from('bot_sessions').select('id,is_virtual,loginid,status,stop_reason,trade_count,strategy_key')
        .eq('user_id', user.id).in('id', sessionIds) : { data: [], error: null };
    if (states.error) return reply({ error: 'Could not verify session activity.' }, 503);
    const modes = new Map((accounts.data ?? []).map(a => [a.loginid, a.is_virtual ? 'demo' : 'real']));
    const bySession = new Map((states.data ?? []).map(row => [row.id, row]));
    const latestFor = new Map<string, string>();
    type OpenRecord = { id: string; session_id: string; loginid: string; broker_contract_id: string; symbol: string;
        contract_type: string; stake: number | null; purchase_time: string | null;
        bot_sessions: { currency: string; is_virtual: boolean; duration_seconds: number; status: string; strategy_key: string; }; };
    const positions = (open.data ?? []) as unknown as OpenRecord[];
    for (const p of positions) {
        if (p.purchase_time && (!latestFor.has(p.session_id) ||
            Date.parse(p.purchase_time) > Date.parse(latestFor.get(p.session_id)!))) latestFor.set(p.session_id, p.purchase_time);
    }
    // The action describes the latest visible server state, never an invented reason for an older trade.
    const trades = records.flatMap(row => {
        const s = bySession.get(row.session_id);
        const knownMode = s && s.loginid === row.loginid ? (s.is_virtual ? 'demo' : 'real') : modes.get(row.loginid);
        let browser: { mode?: 'demo' | 'real'; run?: string; entry?: string; exit?: string; recovery?: number } | null = null;
        if (row.mode === 'supervised' && typeof row.notes === 'string' && row.notes.startsWith(browserPrefix)) {
            try { browser = JSON.parse(row.notes.slice(browserPrefix.length)); } catch { /* existing notes are not metadata */ }
        }
        const mode = knownMode ?? (browser?.mode === 'real' || browser?.mode === 'demo' ? browser.mode
            : /^VRTC?\d+$/i.test(row.loginid ?? '') ? 'demo' : /^CR\d+$/i.test(row.loginid ?? '') ? 'real' : null);
        if (!mode || !row.loginid || !row.contract_type || !row.broker_contract_id || !row.purchased_at) return [];
        let action: string | null = null;
        if (!before && !day && s && s.loginid === row.loginid && row.session_id) {
            const later = latestFor.get(row.session_id);
            if (later && Date.parse(later) >= Date.parse(row.settled_at ?? row.purchased_at)) action = 'Next trade bought';
            else if (!later && terminal.has(s.status)) action = Object.hasOwn(messages, s.stop_reason ?? '')
                ? messages[s.stop_reason!] : 'Session ended';
            if (!later) latestFor.set(row.session_id, row.purchased_at);
        }
        return [{
            id: row.id, account: row.loginid, mode, contractId: row.broker_contract_id, contractType: row.contract_type,
            symbol: row.symbol ?? '', currency: row.currency ?? '', purchasedAt: row.purchased_at, settledAt: row.settled_at,
            session: row.session_id ?? short(browser?.run), stake: row.stake, profit: row.profit, entry: price(browser?.entry), exit: price(browser?.exit),
            duration: row.duration_label, recovery: numeric(browser?.recovery), action, source: browser ? 'Browser' : 'Server', workspace: workspace(s?.strategy_key),
        }];
    });
    for (const row of positions) {
        if (!row.purchase_time || !row.contract_type || !row.broker_contract_id) continue;
        const session = row.bot_sessions;
        trades.push({
            id: row.id, account: row.loginid, mode: session.is_virtual ? 'demo' : 'real', contractId: row.broker_contract_id,
            contractType: row.contract_type, symbol: row.symbol ?? '', currency: session.currency, purchasedAt: row.purchase_time,
            settledAt: null, session: row.session_id, stake: row.stake, profit: null, entry: null, exit: null,
            duration: session.duration_seconds ? `${session.duration_seconds}s` : null, recovery: null, action: null, source: 'Server', workspace: workspace(session.strategy_key),
        });
    }
    const last = records.at(-1);
    return reply({ trades, ...(includePreferences ? { hidden: visibility.hidden, deletedDays: deletions.deletedDays } : {}), next: last && (history.data?.length ?? 0) > PAGE ? { at: last.created_at, id: last.id } : null });
}

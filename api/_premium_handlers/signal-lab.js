'use strict';

const { createHash } = require('node:crypto');
const {
    consumeRateLimit, getBearerToken, getUserFromRequest, isAdminSession, prepareCors, readJsonBody, sendJson, serviceClient,
} = require('./_prem');
const { getSignalLabMarkets, getSignalLabContracts } = require('./_signal_lab_market_catalog');
const { DRAFT_DEFAULTS, normalizeSignalLabSettings } = require('./_signal_lab_settings');
const { suggestSignalLabSchedule, validateSignalLabSchedule } = require('./_signal_lab_schedule');

const TABLE = 'premium_signal_lab_signals';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MARKET = /^[A-Za-z0-9_]{2,40}$/;
const PAGE_SIZE = 30;
const DTO = 'id,revision,market_symbol,contract_family,direction,duration_value,duration_unit,duration_seconds,entry_at,closes_at,suggested_settings,published_at,updated_at';

const asPublic = ({ created_by, updated_by, archived_at, ...row }) => row;
const bad = message => Object.assign(new RangeError(message), { statusCode: 400 });
const isBoomCrash = market => /(^|\W)(boom|crash)(\W|$)/i.test([market.label, market.submarket_display_name].join(' ')) ||
    /^(boom|crash)[0-9_]/i.test(market.symbol);
const stableAdminUuid = username => {
    const h = createHash('sha256').update('premium-signal-lab-admin:' + username).digest('hex');
    return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), '8' + h.slice(17, 20), h.slice(20, 32)].join('-');
};

const readAdmin = async (client, req) => {
    if (!(await isAdminSession(client, req))) return null;
    const tokenHash = createHash('sha256').update(getBearerToken(req)).digest('hex');
    const { data, error } = await client.from('admin_sessions').select('username').eq('token_hash', tokenHash)
        .is('revoked_at', null).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (error) throw error;
    return data?.username ? stableAdminUuid(data.username) : null;
};

const supportedFamilies = (markets, marketSymbol, contractCatalog) => {
    const market = markets.find(item => item.symbol === marketSymbol);
    if (!market) return [];
    const family = isBoomCrash(market) ? 'rise_fall_boom_crash' : 'rise_fall';
    const codes = ['CALL', 'PUT'].map(code => contractCatalog.find(item => item.contract_type === code)?.duration_ranges ?? []);
    return codes.every(ranges => ranges.length) ? [{ family, codes }] : [];
};

const buildDraft = async (input, current) => {
    if (!input || !MARKET.test(input.market_symbol ?? '') || !['rise_fall', 'rise_fall_boom_crash'].includes(input.contract_family) ||
        !['CALL', 'PUT'].includes(input.direction)) throw bad('Select a valid market, contract and direction.');

    if (current && (current.market_symbol !== input.market_symbol || current.contract_family !== input.contract_family)) {
        throw bad('Publish a new signal to change the market or contract type.');
    }

    // The database checks wall-clock freshness under lock. A same-payload
    // Publish retry can still return its receipt after first entry has passed.
    const timing = validateSignalLabSchedule({
        duration: input.duration_value, unit: input.duration_unit,
        entry_at: input.entry_at, closes_at: input.closes_at, nowMs: 0,
    });
    const suggested = normalizeSignalLabSettings(input.suggested_settings);
    const { markets, retry_after_seconds } = await getSignalLabMarkets({ selection: input.market_symbol });
    if (!markets.length) throw Object.assign(new Error('Market verification is pending.'), { statusCode: 429, retryAfterSeconds: retry_after_seconds });
    if (!markets.some(market => market.symbol === input.market_symbol)) throw bad('Select an available Deriv market.');
    const { families } = await getSignalLabContracts(input.market_symbol, { allowRecentVerifiedFallback: !current });
    const allowed = supportedFamilies(markets, input.market_symbol, families).find(item => item.family === input.contract_family);
    if (!allowed || !allowed.codes.every(ranges => ranges.some(range => range.duration_unit === input.duration_unit &&
        range.min <= input.duration_value && input.duration_value <= range.max))) {
        throw bad('Both Rise and Fall must support this duration on the selected market.');
    }
    return {
        market_symbol: input.market_symbol, contract_family: input.contract_family, direction: input.direction,
        duration_value: input.duration_value, duration_unit: input.duration_unit,
        ...timing, suggested_settings: suggested,
    };
};

const listSignals = async (client, { page, admin, now, view }) => {
    if (!Number.isSafeInteger(page) || page < 0 || page > 10_000) throw bad('Invalid page.');
    let query = client.from(TABLE).select(DTO);
    query = admin && view === 'archived' ? query.not('archived_at', 'is', null) : query.is('archived_at', null);
    if (!admin || view === 'published') query = query.gt('closes_at', now);
    if (view === 'expired') query = query.lte('closes_at', now);
    const { data, error } = await query.order(view === 'archived' ? 'archived_at' : view === 'expired' ? 'closes_at' : admin ? 'published_at' : 'entry_at', { ascending: !admin })
        .order('id', { ascending: true }).range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (error) throw error;
    return { signals: data.slice(0, PAGE_SIZE), has_more: data.length > PAGE_SIZE, server_time: now };
};

module.exports = async (req, res) => {
    if (prepareCors(req, res, 'GET, POST, OPTIONS').handled) return;
    if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'Method not allowed' });
    const { allowed } = consumeRateLimit(req, 'premium:signal-lab:' + req.method, req.method === 'POST' ? 45 : 120, 60_000);
    if (!allowed) return sendJson(res, 429, { error: 'Too many requests. Try again shortly.' });

    try {
        const client = serviceClient();
        const now = new Date().toISOString();
        if (req.method === 'GET') {
            const user = await getUserFromRequest(req);
            if (!user) return sendJson(res, 401, { error: 'Authentication required' });
            const entitlement = await client.rpc('fn_has_active_subscription', { p_user_id: user.id });
            if (entitlement.error) throw entitlement.error;
            if (entitlement.data !== true) return sendJson(res, 403, { error: 'Active Premium membership required' });
            const params = new URL(req.url ?? '/', 'https://localhost').searchParams;
            return sendJson(res, 200, await listSignals(client, { admin: false, now, page: Number(params.get('page') ?? 0) }));
        }

        const adminId = await readAdmin(client, req);
        if (!adminId) return sendJson(res, 401, { error: 'Admin authentication required' });
        const { action, args = {} } = (await readJsonBody(req)) || {};
        if (action === 'list') return sendJson(res, 200, await listSignals(client, { admin: true, now, page: args.page ?? 0 }));
        if (action === 'list_sections') {
            const [published, expired, archived] = await Promise.all([
                listSignals(client, { admin: true, now, page: args.published_page ?? 0, view: 'published' }),
                listSignals(client, { admin: true, now, page: args.expired_page ?? 0, view: 'expired' }),
                listSignals(client, { admin: true, now, page: args.archived_page ?? 0, view: 'archived' }),
            ]);
            return sendJson(res, 200, { published, expired, archived, server_time: now });
        }
        if (action === 'archive') {
            if (!UUID.test(args.id ?? '')) throw bad('Invalid signal.');
            const result = await client.from(TABLE).update({ archived_at: now }).eq('id', args.id)
                .lte('closes_at', now).is('archived_at', null).select('id').maybeSingle();
            if (result.error) throw result.error;
            if (result.data) return sendJson(res, 200, { archived: true });
            const existing = await client.from(TABLE).select('archived_at').eq('id', args.id).maybeSingle();
            if (existing.error) throw existing.error;
            if (!existing.data) return sendJson(res, 404, { error: 'Signal not found.' });
            if (existing.data.archived_at) return sendJson(res, 200, { archived: true });
            return sendJson(res, 409, { error: 'Only expired signals can be archived.' });
        }
        if (action === 'delete_expired') {
            if (!UUID.test(args.id ?? '') || args.confirmed !== true) throw bad('Confirm permanent deletion for this signal.');
            const { data, error } = await client.rpc('fn_delete_expired_premium_signal_lab', { p_signal_id: args.id });
            if (error) throw error;
            if (data === 'deleted') return sendJson(res, 200, { deleted: true });
            if (data === 'not_found') return sendJson(res, 404, { error: 'Signal not found.' });
            if (data === 'not_expired') return sendJson(res, 409, { error: 'Only expired signals can be permanently deleted.' });
            throw new Error('Unexpected Signal Lab delete result.');
        }
        if (action === 'suggest_schedule') {
            return sendJson(res, 200, suggestSignalLabSchedule({ duration: args.duration_value, unit: args.duration_unit, nowMs: Date.now() }));
        }
        if (action === 'catalog') {
            const listing = await getSignalLabMarkets({ background: req.signalCatalogBackground });
            const { markets } = listing;
            if (!args.market_symbol) return sendJson(res, 200, { ...listing, draft_defaults: DRAFT_DEFAULTS });
            if (!markets.some(item => item.symbol === args.market_symbol)) throw bad('Market is unavailable.');
            const { families } = await getSignalLabContracts(args.market_symbol);
            return sendJson(res, 200, { supported: supportedFamilies(markets, args.market_symbol, families) });
        }
        if (!['publish', 'edit'].includes(action)) throw bad('Unknown Signal Lab action.');
        const editing = action === 'edit';
        let prior = null;
        if (editing) {
            if (!UUID.test(args.id ?? '') || !Number.isSafeInteger(args.revision) || args.revision < 1) throw bad('Invalid signal revision.');
            const result = await client.from(TABLE).select(DTO).eq('id', args.id).maybeSingle();
            if (result.error) throw result.error;
            if (!result.data || result.data.revision !== args.revision || Date.parse(result.data.closes_at) <= Date.parse(now)) {
                return sendJson(res, 409, { error: 'This signal changed or closed. Refresh it before editing.' });
            }
            prior = result.data;
        } else if (!UUID.test(args.request_id ?? '')) throw bad('Invalid publish request ID.');
        const draft = await buildDraft(args, prior);
        const { data, error } = await client.rpc(editing ? 'fn_edit_premium_signal_lab' : 'fn_publish_premium_signal_lab', {
            p_admin_id: adminId,
            p_payload: draft,
            ...(editing ? { p_signal_id: args.id, p_expected_revision: args.revision } : { p_request_id: args.request_id }),
        });
        if (error?.code === '23505') return sendJson(res, 409, { error: 'This exact signal already exists.' });
        if (error?.code === '22023') return sendJson(res, 409, { error: 'The draft or timing changed. Recheck the preview.' });
        if (error) throw error;
        if (!data?.id) return sendJson(res, 409, { error: 'This signal changed. Refresh and try again.' });
        return sendJson(res, editing ? 200 : 201, { signal: asPublic(data) });
    } catch (error) {
        if (error instanceof RangeError) return sendJson(res, 400, { error: error.message });
        if (error?.statusCode === 429) {
            const retryAfter = Math.max(1, Math.ceil(Number(error.retryAfterSeconds) || 30));
            res.setHeader?.('Retry-After', String(retryAfter));
            const wait = retryAfter < 90 ? `${retryAfter} seconds` : `about ${Math.ceil(retryAfter / 60)} minutes`;
            return sendJson(res, 429, {
                error: `Deriv market verification is briefly unavailable. No signal was published. Your draft is still open; retry in ${wait}.`,
                retry_after_seconds: retryAfter,
            });
        }
        console.error('Premium Signal Lab request failed', error?.code || error?.name);
        return sendJson(res, 503, { error: 'Signal Lab is temporarily unavailable.' });
    }
};

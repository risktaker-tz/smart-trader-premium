const {
    consumeRateLimit,
    getUserFromRequest,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'GET' && req.method !== 'POST' && req.method !== 'DELETE') {
        return sendJson(res, 405, { error: 'Method not allowed' });
    }

    try {
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        const supabase = serviceClient();

        // Journal reads require premium access; retention follows the policy
        // (user may delete their own records; audit/broker evidence untouched).
        if (req.method === 'GET') {
            const { allowed } = consumeRateLimit(req, 'premium:journal', 120, 60000);
                if (!allowed) {
                    return sendJson(res, 429, { error: 'Too many requests' });
            }
            const { data: entitled } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
            if (entitled !== true) return sendJson(res, 403, { error: 'Premium access required' });

            const url = new URL(req.url, 'https://internal');
            const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
            const pageSize = Math.min(Math.max(Number(url.searchParams.get('page_size')) || 50, 1), 200);
            const from = url.searchParams.get('from');
            const to = url.searchParams.get('to');
            const symbol = url.searchParams.get('symbol');
            const mode = url.searchParams.get('mode');
            const format = url.searchParams.get('format');

            let query = supabase
                .from('journal_entries')
                .select('id,loginid,broker_contract_id,symbol,contract_type,duration_label,prediction,stake,payout,profit,currency,mode,purchased_at,settled_at,notes,created_at', { count: 'exact' })
                .eq('user_id', user.id)
                .eq('is_deleted', false)
                .order('purchased_at', { ascending: false, nullsFirst: false })
                .range((page - 1) * pageSize, page * pageSize - 1);
            if (from) query = query.gte('purchased_at', from);
            if (to) query = query.lte('purchased_at', to);
            if (symbol) query = query.eq('symbol', symbol);
            if (mode) query = query.eq('mode', mode);

            const { data, error, count } = await query;
            if (error) throw error;

            const entries = data || [];
            const totals = entries.reduce(
                (acc, e) => {
                    const profit = Number(e.profit) || 0;
                    acc.stake += Number(e.stake) || 0;
                    acc.payout += Number(e.payout) || 0;
                    acc.net_pl += profit;
                    acc.wins += profit > 0 ? 1 : 0;
                    acc.losses += profit < 0 ? 1 : 0;
                    acc.breakeven += profit === 0 ? 1 : 0;
                    return acc;
                },
                { stake: 0, payout: 0, net_pl: 0, wins: 0, losses: 0, breakeven: 0 }
            );

            if (format === 'csv') {
                const header = 'purchased_at,symbol,contract_type,duration,prediction,stake,payout,profit,currency,mode,broker_contract_id,notes';
                const rows = entries.map(e =>
                    [
                        e.purchased_at, e.symbol, e.contract_type, e.duration_label, e.prediction,
                        e.stake, e.payout, e.profit, e.currency, e.mode, e.broker_contract_id,
                        `"${String(e.notes || '').replace(/"/g, '""')}"`,
                    ].join(',')
                );
                return sendJson(res, 200, { csv: [header, ...rows].join('\n') });
            }

            return sendJson(res, 200, { entries, totals, page, page_size: pageSize, total: count });
        }

        if (req.method === 'POST') {
            // Manual journal entry (user records a supervised trade themselves).
            const { allowed } = consumeRateLimit(req, 'premium:journal-write', 30, 60000);
                if (!allowed) {
                    return sendJson(res, 429, { error: 'Too many requests' });
            }
            const body = await readJsonBody(req);
            const num = v => (v == null || v === '' ? null : Number(v));
            const { data, error } = await supabase
                .from('journal_entries')
                .insert({
                    user_id: user.id,
                    session_id: body?.session_id || null,
                    loginid: body?.loginid || null,
                    broker_contract_id: body?.broker_contract_id || null,
                    symbol: body?.symbol || null,
                    contract_type: body?.contract_type || null,
                    duration_label: body?.duration_label || null,
                    prediction: body?.prediction || null,
                    stake: num(body?.stake),
                    payout: num(body?.payout),
                    profit: num(body?.profit),
                    currency: body?.currency || null,
                    mode: body?.mode === 'autonomous' ? 'autonomous' : 'supervised',
                    purchased_at: body?.purchased_at || new Date().toISOString(),
                    settled_at: body?.settled_at || null,
                    notes: String(body?.notes || '').slice(0, 2000),
                })
                .select('id')
                .single();
            if (error) throw error;
            return sendJson(res, 200, { entry: data });
        }

        // DELETE — { mode: 'soft' | 'hard', ids?: string[], before?: iso }
        // Soft delete is the default; hard delete limited to the user's own rows
        // and never touches ledger/audit evidence.
        const body = await readJsonBody(req).catch(() => ({}));
        const ids = Array.isArray(body?.ids) ? body.ids.slice(0, 500) : null;
        const before = body?.before;
        let query = supabase.from('journal_entries').update({ is_deleted: true, deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        if (ids) {
            query = query.in('id', ids);
        } else if (before) {
            query = query.lt('purchased_at', before);
        } else {
            query = query.gt('purchased_at', '1970-01-01T00:00:00Z');
        }
        const { data, error } = await query.eq('user_id', user.id).eq('is_deleted', false).select('id');
        if (error) throw error;
        return sendJson(res, 200, { deleted: (data || []).length, mode: 'soft' });
    } catch (error) {
        return sendJson(res, 500, { error: error.message || 'Internal error' });
    }
};

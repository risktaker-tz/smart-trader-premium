const {
    consumeRateLimit,
    decryptSecret,
    getUserFromRequest,
    prepareCors,
    readJsonBody,
    sendJson,
    serviceClient,
} = require('./_prem');
const deriv = require('./_deriv');

module.exports = async (req, res) => {
    prepareCors(req, res);
    if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
        return sendJson(res, 405, { error: 'Method not allowed' });
    }

    try {
        const user = await getUserFromRequest(req);
        if (!user) return sendJson(res, 401, { error: 'Authentication required' });
        const supabase = serviceClient();
        const { data: entitled } = await supabase.rpc('fn_has_active_subscription', { p_user_id: user.id });
        if (req.method === 'GET' && entitled !== true) {
            return sendJson(res, 403, { error: 'Premium access required' });
        }

        // GET — broker-confirmed open positions for this user.
        if (req.method === 'GET') {
            const { allowed } = consumeRateLimit(req, 'premium:positions', 120, 60000);
                if (!allowed) {
                    return sendJson(res, 429, { error: 'Too many requests' });
            }
            const { data: contracts, error } = await supabase
                .from('broker_contracts')
                .select(`id,loginid,broker_contract_id,symbol,contract_type,stake,payout,purchase_time,
                         expiry_time,status,is_sold,sell_time,sell_price,session_id,
                         bot_sessions(status,mode,strategy_key)`)
                .eq('user_id', user.id)
                .order('created_at', { ascending: false })
                .limit(100);
            if (error) throw error;
            const open = (contracts || []).filter(c => c.status === 'open');
            return sendJson(res, 200, {
                open_positions: open,
                recent: (contracts || []).slice(0, 50),
                server_time: new Date().toISOString(),
            });
        }

        // POST — { action: 'quote' | 'sell', contract_row_id, price? }
        const { allowed } = consumeRateLimit(req, 'premium:sell', 20, 60000);
            if (!allowed) {
                return sendJson(res, 429, { error: 'Too many requests' });
        }
        const body = await readJsonBody(req);
        const action = String(body?.action || '');
        if (!['quote', 'sell'].includes(action)) {
            return sendJson(res, 400, { error: 'Invalid contract action' });
        }
        // Risk reduction remains possible for the owner's existing open position.
        if (entitled !== true) {
            const controls = await supabase.from('premium_client_access_controls')
                .select('access_revoked_at').eq('user_id', user.id).maybeSingle();
            if (controls.error || !controls.data?.access_revoked_at)
                return sendJson(res, 403, { error: 'Premium access required' });
        }
        const rowId = String(body?.contract_row_id || '');
        if (!rowId) return sendJson(res, 400, { error: 'Missing contract_row_id' });

        const { data: contract } = await supabase
            .from('broker_contracts')
            .select('*')
            .eq('id', rowId)
            .eq('user_id', user.id) // ownership enforced server-side
            .maybeSingle();
        if (!contract) return sendJson(res, 404, { error: 'Contract not found' });
        if (contract.status !== 'open') {
            return sendJson(res, 400, { error: 'Contract is no longer open' });
        }

        const { data: connection } = await supabase
            .from('deriv_connections')
            .select('*')
            .eq('user_id', user.id)
            .eq('loginid', contract.loginid)
            .eq('status', 'active')
            .maybeSingle();
        if (!connection) {
            return sendJson(res, 400, { error: 'No active broker connection for this contract' });
        }
        const creds = {
            token: decryptSecret(connection.encrypted_token, connection.token_iv, connection.token_tag),
            loginid: connection.loginid,
        };

        if (action === 'quote') {
            const quote = await deriv.quoteEarlySale(creds, contract.broker_contract_id);
            if (!quote) {
                return sendJson(res, 200, {
                    quote: null,
                    reason: 'Early sale is not currently available for this contract (broker eligibility).',
                });
            }
            return sendJson(res, 200, { quote });
        }

        if (action === 'sell') {
            // Re-check live eligibility immediately before selling; the user
            // must have received a quote and explicitly confirmed (body.confirm === true).
            if (body?.confirm !== true) {
                return sendJson(res, 400, { error: 'Explicit confirmation required' });
            }
            const quote = await deriv.quoteEarlySale(creds, contract.broker_contract_id);
            if (!quote) {
                return sendJson(res, 400, { error: 'Broker reports this contract is not valid to sell' });
            }
            const result = await deriv.sellContract(creds, {
                contract_id: contract.broker_contract_id,
                price: quote.sell_price,
            });
            if (!result?.contract_id) {
                return sendJson(res, 502, { error: 'Broker did not confirm the sale' });
            }
            const soldPrice = result.sold_for ?? quote.sell_price;
            const profit = soldPrice != null && contract.stake != null
                ? Number(soldPrice) - Number(contract.stake)
                : null;
            const { data: updated, error: updateError } = await supabase
                .from('broker_contracts')
                .update({ status: 'sold', is_sold: true, sell_time: new Date().toISOString(), sell_price: soldPrice, updated_at: new Date().toISOString() })
                .eq('id', contract.id)
                .select('*')
                .single();
            if (updateError) throw updateError;
            // Ledger + journal record for the early sale (once).
            await supabase.rpc('fn_post_settlement_once', {
                p_loginid: contract.loginid,
                p_broker_contract_id: contract.broker_contract_id,
                p_user_id: user.id,
                p_session_id: contract.session_id,
                p_profit: profit ?? 0,
                p_contract_uuid: contract.id,
            });
            await supabase.from('journal_entries').insert({
                user_id: user.id,
                session_id: contract.session_id,
                loginid: contract.loginid,
                broker_contract_id: contract.broker_contract_id,
                symbol: contract.symbol,
                contract_type: contract.contract_type,
                stake: contract.stake,
                payout: soldPrice,
                profit,
                currency: connection.currency,
                mode: 'supervised',
                purchased_at: contract.purchase_time,
                settled_at: new Date().toISOString(),
                notes: 'Early sale (user-confirmed)',
            });
            return sendJson(res, 200, { sold: true, contract: updated, sold_for: soldPrice, profit });
        }

        return sendJson(res, 400, { error: 'Unknown action' });
    } catch (error) {
        const status = error.statusCode || 500;
        return sendJson(res, status, { error: error.message || 'Internal error' });
    }
};

const { createClient } = require('@supabase/supabase-js');
const WebSocket = require('ws');
const {
    authorizeDerivToken,
    consumeRateLimit,
    getBearerToken,
    isValidDerivLoginid,
    normalizeDerivLoginid,
    prepareCors,
    readJsonBody,
    sendJson,
} = require('./_security');

const DERIV_REST_BASE_URL = 'https://api.derivws.com';
const DERIV_APP_ID = process.env.APP_ID || '33Iv4avyjrjcCHpv0zWZi';
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const openDerivSocket = websocketUrl =>
    new Promise((resolve, reject) => {
        const socket = new WebSocket(websocketUrl);
        const timer = setTimeout(() => {
            socket.close();
            reject(new Error('Deriv connection timed out'));
        }, 10000);

        socket.addEventListener('open', () => {
            clearTimeout(timer);
            resolve(socket);
        });
        socket.addEventListener('error', () => {
            clearTimeout(timer);
            reject(new Error('Deriv connection failed'));
        });
    });

const getAuthenticatedWebSocketUrl = async ({ token, loginid }) => {
    const response = await fetch(
        `${DERIV_REST_BASE_URL}/trading/v1/options/accounts/${encodeURIComponent(loginid)}/otp`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Deriv-App-ID': DERIV_APP_ID,
                'Content-Type': 'application/json',
            },
        }
    );
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
        const upstreamError = Array.isArray(payload?.errors) ? payload.errors[0] : payload?.error;
        const error = new Error(upstreamError?.message || 'Deriv WebSocket authorization failed.');
        error.code = upstreamError?.code || 'WebSocketOtpFailed';
        error.statusCode = response.status === 401 || response.status === 403 ? response.status : 502;
        throw error;
    }

    const websocketUrl = String(payload?.data?.url || '').trim();
    let parsedWebSocketUrl;
    try {
        parsedWebSocketUrl = new URL(websocketUrl);
    } catch {
        parsedWebSocketUrl = null;
    }
    if (!parsedWebSocketUrl || parsedWebSocketUrl.protocol !== 'wss:') {
        const error = new Error('Deriv did not return an authenticated WebSocket URL.');
        error.code = 'WebSocketOtpMissing';
        error.statusCode = 502;
        throw error;
    }

    return websocketUrl;
};

const sendDeriv = (socket, payload) =>
    new Promise((resolve, reject) => {
        const reqId = Math.floor(Math.random() * 1e9);
        const timer = setTimeout(() => {
            socket.removeEventListener('message', handleMessage);
            reject(new Error('Deriv request timed out'));
        }, 12000);

        const handleMessage = event => {
            let response;
            try {
                response = JSON.parse(event.data);
            } catch {
                return;
            }
            if (response.req_id !== reqId) return;
            clearTimeout(timer);
            socket.removeEventListener('message', handleMessage);
            if (response.error) {
                reject(new Error(response.error.message || 'Deriv request failed'));
                return;
            }
            resolve(response);
        };

        socket.addEventListener('message', handleMessage);
        socket.send(JSON.stringify({ ...payload, req_id: reqId }));
    });

const toNumber = value => {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
};

const buildParticipantSnapshot = participant => {
    if (!participant) return null;

    const status = participant.status || 'not_joined';
    const reason = participant.disqualification_reason || '';
    const labels = {
        pending_start_balance: 'Joined',
        active: 'Competing',
        disqualified: 'Disqualified',
        closed: 'Completed',
        withdrawn: 'Withdrawn',
    };
    const messages = {
        pending_start_balance:
            'You have joined. Your starting balance will lock on your first qualifying real-account trade.',
        active: 'You are competing. Your ranking is based on percentage growth from your locked starting balance.',
        disqualified: reason ? `You have been disqualified: ${reason}` : 'You have been disqualified from this competition.',
        closed: 'Your competition entry is complete.',
        withdrawn: 'Your competition entry has been withdrawn.',
    };

    return {
        id: participant.id,
        status,
        status_label: labels[status] || status,
        message: messages[status] || 'Competition status is available.',
        disqualification_reason: participant.disqualification_reason,
        growth_percent: Number(participant.growth_percent || 0),
        deposits_after_lock: Number(participant.deposits_after_lock || 0),
        withdrawals_after_lock: Number(participant.withdrawals_after_lock || 0),
        starting_balance: participant.starting_balance,
        current_balance: participant.current_balance,
        account_currency: participant.account_currency,
        joined_at: participant.joined_at,
        starting_balance_locked_at: participant.starting_balance_locked_at,
        last_synced_at: participant.last_synced_at,
    };
};

const fetchParticipantStatus = async ({ supabase, loginid }) => {
    const { data, error } = await supabase
        .from('competition_participants')
        .select(
            'id,status,disqualification_reason,growth_percent,deposits_after_lock,withdrawals_after_lock,starting_balance,current_balance,account_currency,joined_at,starting_balance_locked_at,last_synced_at'
        )
        .eq('deriv_loginid', loginid.toUpperCase())
        .order('joined_at', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) return null;
    return buildParticipantSnapshot(data);
};

const syncStatement = async ({ supabase, token, loginid }) => {
    const account = await authorizeDerivToken(token, loginid);
    const authorizedLoginid = String(account.loginid || '').toUpperCase();

    if (account.is_virtual === 1 || account.is_virtual === true || String(account.account_type).toLowerCase() === 'demo') {
        return { success: false, statusCode: 403, message: 'Competitions are strictly for real Deriv accounts.' };
    }

    const websocketUrl = await getAuthenticatedWebSocketUrl({ token, loginid: authorizedLoginid });
    const socket = await openDerivSocket(websocketUrl);
    try {
        const balanceResponse = await sendDeriv(socket, { balance: 1 });
        const balance = toNumber(balanceResponse.balance?.balance);
        const currency = balanceResponse.balance?.currency || account.currency || 'USD';

        const statementResponse = await sendDeriv(socket, {
            statement: 1,
            description: 1,
            limit: 100,
        });
        const transactions = (statementResponse.statement?.transactions || []).slice().reverse();

        let recorded = 0;
        for (const transaction of transactions) {
            const actionType = String(transaction.action_type || transaction.action || '').toLowerCase();
            const amount = Math.abs(Number(transaction.amount || 0));
            const balanceAfter = toNumber(transaction.balance_after);
            const basePayload = {
                deriv_loginid: authorizedLoginid,
                account_type: 'real',
                account_currency: currency,
                transaction_id: String(transaction.transaction_id || ''),
                contract_id: transaction.contract_id ? String(transaction.contract_id) : null,
                balance_after: balanceAfter,
                raw_transaction_time: transaction.transaction_time || transaction.purchase_time || null,
            };

            if (actionType === 'buy' || actionType === 'sell') {
                const profit = actionType === 'sell' ? toNumber(transaction.amount) : null;
                const stake = actionType === 'buy' ? amount : 0;
                const balanceBefore = actionType === 'buy' && balanceAfter !== null ? balanceAfter + stake : null;
                const { error } = await supabase.rpc('competition_record_trade_event', {
                    p_payload: {
                        ...basePayload,
                        event_type: actionType,
                        stake,
                        profit,
                        balance_before: balanceBefore,
                    },
                });
                if (!error) recorded++;
            }

            if (actionType === 'deposit' || actionType === 'withdrawal') {
                const { error } = await supabase.rpc('competition_record_cash_event', {
                    p_payload: {
                        ...basePayload,
                        event_type: actionType,
                        amount,
                    },
                });
                if (!error) recorded++;
            }
        }

        if (balance !== null) {
            await supabase.rpc('competition_record_trade_event', {
                p_payload: {
                    deriv_loginid: authorizedLoginid,
                    account_type: 'real',
                    account_currency: currency,
                    event_type: 'balance_snapshot',
                    transaction_id: `balance-${Date.now()}`,
                    balance_after: balance,
                    stake: 0,
                },
            });
        }

        const participant = await fetchParticipantStatus({ supabase, loginid: authorizedLoginid });

        return { success: true, statusCode: 200, recorded, balance, currency, participant };
    } finally {
        try {
            socket.close();
        } catch {
            // The connection may already be closed after an upstream failure.
        }
    }
};

module.exports = async (request, response) => {
    const cors = prepareCors(request, response);
    if (cors.handled) return;

    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }

    if (request.headers.origin && !cors.allowed) {
        sendJson(response, 403, { error: 'Unsupported request origin' });
        return;
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { error: 'Competition sync service is not configured.' });
        return;
    }

    try {
        const rate = consumeRateLimit(request, 'competition-sync', 20, 60 * 1000);
        if (!rate.allowed) {
            response.setHeader('Retry-After', String(rate.retryAfterSeconds));
            sendJson(response, 429, { error: 'Too many sync requests. Please wait and try again.' });
            return;
        }
        const body = await readJsonBody(request, 24 * 1024);
        const token = getBearerToken(request);
        const loginid = normalizeDerivLoginid(body.loginid);

        if (!token || !isValidDerivLoginid(loginid)) {
            sendJson(response, 400, { error: 'Missing or invalid sync credentials.' });
            return;
        }

        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
            auth: { persistSession: false },
        });
        const result = await syncStatement({ supabase, token, loginid });
        sendJson(response, result.statusCode, result.success ? result : { error: result.message });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        console.error('Competition sync failed.', {
            stage: error?.code || 'sync',
            message: error instanceof Error ? error.message : 'Unknown error',
        });
        sendJson(response, statusCode, {
            error: statusCode === 500 ? 'Competition sync failed.' : error.message,
        });
    }
};

module.exports.getAuthenticatedWebSocketUrl = getAuthenticatedWebSocketUrl;

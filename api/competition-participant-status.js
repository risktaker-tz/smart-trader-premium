const { createClient } = require('@supabase/supabase-js');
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

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const buildParticipantSnapshot = participant => {
    if (!participant) {
        return {
            status: 'not_joined',
            status_label: 'Not joined',
            message: 'Complete the form and accept the terms to join this competition.',
        };
    }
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
        pending_start_balance: 'You have joined. Your starting balance will lock on your first qualifying real-account trade.',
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
        rank_position: participant.rank_position || null,
        starting_balance: participant.starting_balance,
        current_balance: participant.current_balance,
        account_currency: participant.account_currency,
        joined_at: participant.joined_at,
        starting_balance_locked_at: participant.starting_balance_locked_at,
        last_synced_at: participant.last_synced_at,
    };
};

module.exports = async (request, response) => {
    const cors = prepareCors(request, response);
    if (cors.handled) return;
    if (request.headers.origin && !cors.allowed) {
        sendJson(response, 403, { error: 'Unsupported request origin' });
        return;
    }
    if (request.method !== 'POST') {
        response.setHeader('Allow', 'POST');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }
    const rate = consumeRateLimit(request, 'competition-status', 60, 60 * 1000);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { error: 'Too many status requests. Please wait and try again.' });
        return;
    }
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, { error: 'Competition status is temporarily unavailable.' });
        return;
    }
    const token = getBearerToken(request);
    if (!token) {
        sendJson(response, 401, { error: 'A valid Deriv session is required.' });
        return;
    }

    try {
        const body = await readJsonBody(request, 8 * 1024);
        const competitionId = String(body.competition_id || '').trim();
        const requestedLoginid = normalizeDerivLoginid(body.loginid);
        if (!UUID_PATTERN.test(competitionId) || !isValidDerivLoginid(requestedLoginid)) {
            sendJson(response, 400, { error: 'Invalid competition.' });
            return;
        }
        const account = await authorizeDerivToken(token, requestedLoginid);
        const loginid = String(account.loginid || '').toUpperCase();
        const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
        const { data, error } = await supabase
            .from('competition_participants')
            .select('id,status,disqualification_reason,growth_percent,deposits_after_lock,withdrawals_after_lock,starting_balance,current_balance,account_currency,joined_at,starting_balance_locked_at,last_synced_at')
            .eq('competition_id', competitionId)
            .eq('deriv_loginid', loginid)
            .order('joined_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (error) throw error;
        let participant = data;
        if (participant && ['active', 'closed'].includes(participant.status) && participant.starting_balance !== null) {
            const { data: rankedRows, error: rankError } = await supabase
                .from('competition_participants')
                .select('id')
                .eq('competition_id', competitionId)
                .in('status', ['active', 'closed'])
                .not('starting_balance', 'is', null)
                .order('growth_percent', { ascending: false })
                .order('joined_at', { ascending: true });
            if (rankError) throw rankError;
            const rankIndex = (rankedRows || []).findIndex(row => row.id === participant.id);
            participant = { ...participant, rank_position: rankIndex >= 0 ? rankIndex + 1 : null };
        }
        sendJson(response, 200, { participant: buildParticipantSnapshot(participant) });
    } catch (error) {
        const statusCode = Number(error?.statusCode) || 500;
        sendJson(response, statusCode, { error: statusCode === 500 ? 'Competition status could not be loaded.' : error.message });
    }
};

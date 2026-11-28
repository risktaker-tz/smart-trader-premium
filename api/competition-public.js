const { createClient } = require('@supabase/supabase-js');
const { consumeRateLimit, sendJson } = require('./_security');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;

const DEFAULT_SUMMARY = {
    feature_enabled: false,
    status: 'disabled',
    title: 'Trading Competition',
    description: 'Competitions are currently closed.',
    prizes: [],
    terms_version: 'v1',
};

const parseSummary = rawValue => {
    if (!rawValue) return DEFAULT_SUMMARY;

    try {
        const parsed = JSON.parse(rawValue);
        if (!parsed || typeof parsed !== 'object') return DEFAULT_SUMMARY;

        return {
            ...DEFAULT_SUMMARY,
            ...parsed,
            feature_enabled: parsed.feature_enabled === true,
            prizes: Array.isArray(parsed.prizes) ? parsed.prizes : [],
        };
    } catch {
        return DEFAULT_SUMMARY;
    }
};

const statusLabel = status => {
    const labels = {
        pending_start_balance: 'Joined',
        active: 'Qualified',
        disqualified: 'Disqualified',
        closed: 'Completed',
        withdrawn: 'Withdrawn',
    };
    return labels[status] || status || 'Joined';
};

const buildLeaderboardRows = (participants = [], prizePositions = 3) => {
    const eligible = participants
        .filter(participant => ['active', 'closed'].includes(participant.status) && participant.starting_balance !== null)
        .sort((a, b) => Number(b.growth_percent || 0) - Number(a.growth_percent || 0) || new Date(a.joined_at) - new Date(b.joined_at));
    const rankById = new Map();

    eligible.forEach((participant, index) => {
        rankById.set(participant.id, index + 1);
    });

    return participants
        .slice()
        .sort((a, b) => {
            const rankA = rankById.get(a.id) || 999999;
            const rankB = rankById.get(b.id) || 999999;
            if (rankA !== rankB) return rankA - rankB;
            const statusOrder = { pending_start_balance: 2, active: 1, closed: 1, withdrawn: 3, disqualified: 4 };
            return (statusOrder[a.status] || 9) - (statusOrder[b.status] || 9) || new Date(a.joined_at) - new Date(b.joined_at);
        })
        .map(participant => {
            const rank = rankById.get(participant.id) || null;
            return {
                rank_position: rank,
                display_name: participant.display_name,
                country_code: participant.country_code,
                country_name: participant.country_name,
                status: participant.status,
                status_label: statusLabel(participant.status),
                disqualification_reason: participant.status === 'disqualified'
                    ? participant.disqualification_reason
                    : null,
                growth_percent: Number(participant.growth_percent || 0),
                account_currency: participant.account_currency,
                is_prize_position: Boolean(rank && rank <= prizePositions),
                joined_at: participant.joined_at,
                starting_balance_locked_at: participant.starting_balance_locked_at,
            };
        });
};

module.exports = async (request, response) => {
    if (request.method !== 'GET') {
        response.setHeader('Allow', 'GET');
        sendJson(response, 405, { error: 'Method not allowed' });
        return;
    }
    const rate = consumeRateLimit(request, 'competition-public', 120, 60 * 1000);
    if (!rate.allowed) {
        response.setHeader('Retry-After', String(rate.retryAfterSeconds));
        sendJson(response, 429, { summary: DEFAULT_SUMMARY, leaderboard: [], history: [] });
        return;
    }

    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
        sendJson(response, 503, {
            summary: DEFAULT_SUMMARY,
            leaderboard: [],
            error: 'Competition public service is not configured.',
        });
        return;
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false },
    });

    try {
        const { data: settings, error: settingsError } = await supabase
            .from('app_settings')
            .select('key,value')
            .in('key', ['competition_feature_enabled', 'competition_public_summary']);

        if (settingsError) throw settingsError;

        const settingsMap = (settings || []).reduce((map, item) => {
            if (item.key) map[item.key] = item.value || '';
            return map;
        }, {});
        const featureEnabled = settingsMap.competition_feature_enabled === 'true';
        const summary = {
            ...parseSummary(settingsMap.competition_public_summary),
            feature_enabled: featureEnabled,
        };
        if (!featureEnabled) summary.status = 'disabled';

        const isPublicCompetitionVisible = summary.feature_enabled === true && !['disabled', 'cancelled'].includes(summary.status);
        let leaderboard = [];
        if (isPublicCompetitionVisible && summary.id) {
            const { data: participants, error: participantsError } = await supabase
                .from('competition_participants')
                .select(
                    'id,display_name,country_code,country_name,status,disqualification_reason,growth_percent,starting_balance,account_currency,joined_at,starting_balance_locked_at'
                )
                .eq('competition_id', summary.id)
                .order('growth_percent', { ascending: false })
                .limit(100);

            if (participantsError) throw participantsError;
            leaderboard = buildLeaderboardRows(participants || [], Number(summary.prize_positions || 3));
        }

        if (!isPublicCompetitionVisible) {
            sendJson(response, 200, { summary, leaderboard: [], history: [] });
            return;
        }

        const { data: pastCompetitions, error: historyError } = await supabase
            .from('competitions')
            .select('id,title,description,starts_at,ends_at,prize_positions')
            .eq('feature_enabled', true)
            .eq('status', 'closed')
            .neq('id', summary.id || '00000000-0000-0000-0000-000000000000')
            .order('ends_at', { ascending: false })
            .limit(6);

        if (historyError) throw historyError;

        const history = [];
        for (const competition of pastCompetitions || []) {
            const { data: rows } = await supabase
                .from('competition_participants')
                .select(
                    'id,display_name,country_code,country_name,status,disqualification_reason,growth_percent,starting_balance,account_currency,joined_at,starting_balance_locked_at'
                )
                .eq('competition_id', competition.id)
                .order('growth_percent', { ascending: false })
                .limit(10);

            history.push({
                ...competition,
                top_results: buildLeaderboardRows(rows || [], Number(competition.prize_positions || 3)).slice(0, 10),
            });
        }

        sendJson(response, 200, { summary, leaderboard, history });
    } catch {
        sendJson(response, 500, {
            summary: DEFAULT_SUMMARY,
            leaderboard: [],
            error: 'Competition public service failed.',
        });
    }
};

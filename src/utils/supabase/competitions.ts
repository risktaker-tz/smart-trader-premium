import { DEFAULT_APP_SETTINGS, getAppSettingsByKeys } from './appSettings';
import { adminRpc } from './adminApi';

export type TCompetitionUnit = 'hourly' | 'daily' | 'weekly' | 'monthly';
export type TCompetitionStatus = 'disabled' | 'scheduled' | 'active' | 'closed' | 'cancelled';

export type TCompetitionPrize = {
    rank_position: number;
    prize_amount: number;
    prize_currency: string;
};

export type TPublicCompetitionSummary = {
    id?: string;
    feature_enabled: boolean;
    status: TCompetitionStatus;
    title: string;
    description: string;
    competition_type?: TCompetitionUnit;
    duration_value?: number;
    starts_at?: string | null;
    ends_at?: string | null;
    prize_positions?: number;
    prizes: TCompetitionPrize[];
    terms_version?: string;
};

export type TCompetitionAdminConfig = TPublicCompetitionSummary & {
    terms_text: string;
};

export type TCompetitionParticipantStatus =
    | 'pending_start_balance'
    | 'active'
    | 'disqualified'
    | 'closed'
    | 'withdrawn';

export type TAdminCompetitionParticipant = {
    id: string;
    competition_id: string;
    display_name: string;
    email: string;
    phone: string;
    country_code: string;
    country_name: string;
    trading_account_number: string | null;
    deriv_loginid: string;
    account_currency: string;
    status: TCompetitionParticipantStatus;
    disqualification_reason: string | null;
    starting_balance: number | null;
    current_balance: number | null;
    growth_percent: number;
    deposits_after_lock: number;
    withdrawals_after_lock: number;
    joined_at: string;
    starting_balance_locked_at: string | null;
    last_synced_at: string | null;
};

export type TCompetitionWinnerExportRow = {
    rank_position: number;
    prize_amount: number;
    prize_currency: string;
    display_name: string;
    email: string;
    phone: string;
    country_code: string;
    country_name: string;
    deriv_loginid: string;
    trading_account_number: string | null;
    growth_percent: number;
    starting_balance: number | null;
    current_balance: number | null;
    finalized_at: string;
    paid_at: string | null;
};

export type TCompetitionLeaderboardRow = {
    rank_position: number | null;
    display_name: string;
    country_code: string;
    country_name: string;
    status?: TCompetitionParticipantStatus;
    status_label?: string;
    disqualification_reason?: string | null;
    growth_percent: number;
    starting_balance?: number | null;
    current_balance?: number | null;
    account_currency?: string;
    is_prize_position?: boolean;
    joined_at?: string | null;
    starting_balance_locked_at?: string | null;
};

export type TCompetitionHistoryItem = {
    id: string;
    title: string;
    description: string;
    starts_at?: string | null;
    ends_at?: string | null;
    prize_positions: number;
    top_results: TCompetitionLeaderboardRow[];
};

export type TCompetitionParticipantSnapshot = {
    id?: string;
    status: TCompetitionParticipantStatus | 'not_joined';
    status_label: string;
    message: string;
    disqualification_reason?: string | null;
    growth_percent?: number;
    deposits_after_lock?: number;
    withdrawals_after_lock?: number;
    rank_position?: number | null;
    starting_balance?: number | null;
    current_balance?: number | null;
    account_currency?: string;
    joined_at?: string | null;
    starting_balance_locked_at?: string | null;
    last_synced_at?: string | null;
};

type TCompetitionPublicSnapshot = {
    summary: TPublicCompetitionSummary;
    leaderboard: TCompetitionLeaderboardRow[];
    history?: TCompetitionHistoryItem[];
};

export type TCompetitionRegistrationPayload = {
    competition_id: string;
    display_name: string;
    email: string;
    phone: string;
    country_code: string;
    country_name: string;
    trading_account_number?: string;
    deriv_loginid: string;
    account_currency: string;
    account_type: 'real' | 'demo';
    terms_version: string;
};

const COMPETITION_FEATURE_KEY = 'competition_feature_enabled';
const COMPETITION_SUMMARY_KEY = 'competition_public_summary';

const DEFAULT_SUMMARY: TPublicCompetitionSummary = {
    feature_enabled: DEFAULT_APP_SETTINGS.competition_feature_enabled === 'true',
    status: 'disabled',
    title: 'Trading Competition',
    description: 'Competitions are currently closed.',
    prizes: [],
    terms_version: 'v1',
};

const parseSummary = (rawValue?: string | null): TPublicCompetitionSummary => {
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

const fetchPublicCompetitionSnapshot = async (): Promise<TCompetitionPublicSnapshot | null> => {
    try {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? window.setTimeout(() => controller.abort(), 10000) : null;

        const response = await fetch('/api/competition-public', {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: controller?.signal,
        });

        if (timer) window.clearTimeout(timer);
        if (!response.ok) return null;

        const payload = await response.json();
        if (!payload?.summary) return null;

        return {
            summary: {
                ...DEFAULT_SUMMARY,
                ...payload.summary,
                feature_enabled: payload.summary.feature_enabled === true,
                prizes: Array.isArray(payload.summary.prizes) ? payload.summary.prizes : [],
            },
            leaderboard: Array.isArray(payload.leaderboard) ? payload.leaderboard : [],
        };
    } catch {
        return null;
    }
};

export const fetchPublicCompetitionSummary = async (): Promise<TPublicCompetitionSummary> => {
    const snapshot = await fetchPublicCompetitionSnapshot();
    if (snapshot?.summary) return snapshot.summary;

    const settings = await getAppSettingsByKeys([COMPETITION_FEATURE_KEY, COMPETITION_SUMMARY_KEY]);
    const summary = parseSummary(settings[COMPETITION_SUMMARY_KEY] || DEFAULT_APP_SETTINGS.competition_public_summary);
    const featureEnabled = settings[COMPETITION_FEATURE_KEY] === 'true';

    return {
        ...summary,
        feature_enabled: featureEnabled,
        status: featureEnabled ? summary.status : 'disabled',
    };
};

export const fetchPublicCompetitionLeaderboard = async (
    competitionId?: string
): Promise<TCompetitionLeaderboardRow[]> => {
    if (!competitionId) return [];

    try {
        const snapshot = await fetchPublicCompetitionSnapshot();
        if (snapshot?.summary?.id === competitionId) return snapshot.leaderboard;
        return [];
    } catch {
        return [];
    }
};

export const fetchPublicCompetitionHistory = async (): Promise<TCompetitionHistoryItem[]> => {
    try {
        const snapshot = await fetchPublicCompetitionSnapshot();
        return Array.isArray(snapshot?.history) ? snapshot.history : [];
    } catch {
        return [];
    }
};

export const fetchAdminCompetitionConfig = async (): Promise<TCompetitionAdminConfig> => {
    try {
        const { data, error } = await adminRpc<TCompetitionAdminConfig>('admin_get_competition_config');

        if (!error && data) {
            return {
                ...DEFAULT_SUMMARY,
                ...(data as TCompetitionAdminConfig),
                prizes: Array.isArray((data as TCompetitionAdminConfig).prizes)
                    ? (data as TCompetitionAdminConfig).prizes
                    : [],
                terms_text: (data as TCompetitionAdminConfig).terms_text || '',
            };
        }
    } catch {
        // The migration may not be applied yet; fall back to public settings so the admin page stays readable.
    }

    const summary = await fetchPublicCompetitionSummary();
    return {
        ...summary,
        terms_text:
            'Competition is strictly for real Deriv accounts. Demo accounts are not eligible. Deposits after the starting balance is locked cause automatic disqualification. Withdrawals are allowed and reduce the growth calculation.',
    };
};

export const saveCompetitionAdminConfig = async (config: TCompetitionAdminConfig): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_save_competition_config', {
            p_config: config,
        });

        if (error) {
            console.error('Failed to save competition config:', error);
            return false;
        }

        return data === true;
    } catch (error) {
        console.error('Failed to save competition config:', error);
        return false;
    }
};

export const registerCompetitionParticipant = async (payload: TCompetitionRegistrationPayload, token: string) => {
    try {
        const response = await fetch('/api/competition-register', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return { success: false, message: data.error || 'Competition signup failed.' };
        return data as {
            success: boolean;
            message?: string;
            participant_id?: string;
            already_joined?: boolean;
            participant?: TCompetitionParticipantSnapshot;
        };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Competition signup failed.',
        };
    }
};

export const fetchCompetitionParticipantStatus = async (
    competitionId: string,
    token: string,
    loginid: string
): Promise<TCompetitionParticipantSnapshot | null> => {
    if (!competitionId || !token || !loginid) return null;

    try {
        const response = await fetch('/api/competition-participant-status', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ competition_id: competitionId, loginid }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) return null;
        return (payload.participant || null) as TCompetitionParticipantSnapshot | null;
    } catch {
        return null;
    }
};

export const syncCompetitionAccount = async (token: string, loginid: string) => {
    try {
        const response = await fetch('/api/competition-sync', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ loginid }),
        });
        const payload = await response.json().catch(() => ({}));
        return {
            success: response.ok,
            message: payload.error || payload.message || '',
            recorded: payload.recorded || 0,
            participant: payload.participant || null,
        };
    } catch (error) {
        return {
            success: false,
            message: error instanceof Error ? error.message : 'Competition sync failed.',
            recorded: 0,
            participant: null,
        };
    }
};

export const fetchAdminCompetitionParticipants = async (
    competitionId?: string
): Promise<TAdminCompetitionParticipant[]> => {
    try {
        const { data, error } = await adminRpc<TAdminCompetitionParticipant[]>('admin_list_competition_participants', {
            p_competition_id: competitionId || null,
        });

        if (error) {
            console.error('Failed to load competition participants:', error);
            return [];
        }

        return Array.isArray(data) ? (data as TAdminCompetitionParticipant[]) : [];
    } catch (error) {
        console.error('Failed to load competition participants:', error);
        return [];
    }
};

export const setCompetitionParticipantStatus = async (
    participantId: string,
    status: TCompetitionParticipantStatus,
    reason?: string
): Promise<boolean> => {
    try {
        const { data, error } = await adminRpc<boolean>('admin_set_competition_participant_status', {
            p_participant_id: participantId,
            p_status: status,
            p_reason: reason || null,
        });

        if (error) {
            console.error('Failed to update participant status:', error);
            return false;
        }

        return data === true;
    } catch (error) {
        console.error('Failed to update participant status:', error);
        return false;
    }
};

export const finalizeCompetitionWinners = async (competitionId?: string) => {
    try {
        const { data, error } = await adminRpc<unknown[]>('admin_finalize_competition_winners', {
            p_competition_id: competitionId || null,
        });

        if (error) {
            console.error('Failed to finalize competition winners:', error);
            return [];
        }

        return Array.isArray(data) ? data : [];
    } catch (error) {
        console.error('Failed to finalize competition winners:', error);
        return [];
    }
};

export const exportCompetitionWinners = async (
    competitionId?: string
): Promise<TCompetitionWinnerExportRow[]> => {
    try {
        const { data, error } = await adminRpc<TCompetitionWinnerExportRow[]>('admin_export_competition_winners', {
            p_competition_id: competitionId || null,
        });

        if (error) {
            console.error('Failed to export competition winners:', error);
            return [];
        }

        return Array.isArray(data) ? (data as TCompetitionWinnerExportRow[]) : [];
    } catch (error) {
        console.error('Failed to export competition winners:', error);
        return [];
    }
};

export const clearCompetitionRecords = async (competitionId?: string): Promise<boolean> => {
    if (!competitionId) return false;

    try {
        const { data, error } = await adminRpc<boolean>('admin_clear_competition_records', {
            p_competition_id: competitionId,
        });

        if (error) {
            console.error('Failed to clear competition records:', error);
            return false;
        }

        return data === true;
    } catch (error) {
        console.error('Failed to clear competition records:', error);
        return false;
    }
};

export type TSignalSchedule = {
    published_at: string | null;
    access_until: string | null;
    candle_seconds: number | null;
    entry_window_start: string;
    entry_window_end: string;
    preferred_entry_at: string | null;
    expires_at: string;
};

export type TSignalRisk = {
    suggested_max_attempts: number | null;
    max_recovery_attempts: number;
    progression_type: 'none' | 'martingale' | 'add' | 'percentage' | 'compound_win' | 'compound_loss';
    stop_on_first_win: boolean;
    note: string;
};

export type TSignal = {
    id: string;
    title: string;
    rationale: string | null;
    category: 'short_term' | 'long_term';
    symbol: string;
    symbol_label: string;
    contract_category: string;
    direction: string;
    barrier: string | null;
    barrier2?: string | null;
    duration: { value: number; unit: string };
    schedule: TSignalSchedule;
    risk_guidance: TSignalRisk;
    status: string;
    can_take?: boolean;
    revision: number;
    version: number;
    updated_at: string;
    following: boolean;
};

export type TSignalAttempt = {
    attempt_no: number;
    slot_index: number | null;
    kind: 'reference' | 'member';
    status: string;
    entry_ts: string | null;
    settled_at: string | null;
    stake: number | null;
    pnl: number | null;
    result_currency: string | null;
    outcome_source: string | null;
};

export type TSignalDetail = {
    signal: TSignal;
    revisions: Array<{ revision: number; reason: string | null; at: string }>;
    attempts: TSignalAttempt[];
};

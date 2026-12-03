/**
 * Smart Traders Premium — Range Trader core types.
 *
 * Framework-portable module: no React, no DOM, no Node-only APIs. The engine
 * operates on injected Store/Broker/Clock interfaces so the same code runs on
 * Vercel serverless today and Cloudflare Workers/Durable Objects after the
 * migration (MASTER BRIEF §12, §18).
 */

export type DerivAccountKind = 'practice' | 'live';

export type RangeSessionStatus =
    | 'draft'
    | 'ready'
    | 'waiting_boundary'
    | 'preparing_entry'
    | 'buy_pending'
    | 'buy_outcome_unknown'
    | 'open'
    | 'reconciling'
    | 'settled'
    | 'recovery_ready'
    | 'stop_requested'
    | 'stopped'
    | 'suspended'
    | 'completed'
    | 'manually_sold'
    | 'error_requires_review';

/** Terminal statuses — no further automated purchases may be scheduled. */
export const TERMINAL_SESSION_STATUSES: ReadonlySet<RangeSessionStatus> = new Set([
    'stopped',
    'completed',
    'suspended',
    'error_requires_review',
    'manually_sold',
]);

export type RangeLayerStatus =
    | 'active'
    | 'bridge_pending'
    | 'waiting_boundary'
    | 'buy_pending'
    | 'buy_outcome_unknown'
    | 'open_contract'
    | 'reconciling'
    | 'manually_sold'
    | 'stopped'
    | 'completed'
    | 'error';

export type RangeEventKind =
    | 'prepare_entry'
    | 'entry_due'
    | 'pre_expiry'
    | 'settlement_reconcile'
    | 'recovery_sweep'
    | 'bridge_due'
    | 'authorization_deadline';

export type RangeEventStatus = 'pending' | 'running' | 'done' | 'cancelled' | 'failed';

export type IntentStatus =
    | 'persisted'
    | 'proposal_ok'
    | 'submitted'
    | 'confirmed'
    | 'outcome_unknown'
    | 'rejected'
    | 'aborted';

export type ContractStatus =
    | 'open'
    | 'won'
    | 'lost'
    | 'sold'
    | 'cancelled'
    | 'unknown';

export type SellScope = 'one' | 'selected' | 'all_eligible';

export type SellOutcomeState = 'sold' | 'rejected' | 'not_sellable' | 'unknown' | 'failed';

export const RANGE_MIN_SECONDS = 5 * 60;
export const RANGE_DEFAULT_SECONDS = 15 * 60;

/** Grid presets — timeframe grid (entry schedule), not necessarily contract duration. */
export const GRID_PRESETS_SECONDS = [
    RANGE_MIN_SECONDS,
    RANGE_DEFAULT_SECONDS,
    30 * 60, // 30M
    45 * 60, // 45M
    60 * 60, // 1H
    2 * 60 * 60,
    3 * 60 * 60,
    4 * 60 * 60,
    5 * 60 * 60,
    6 * 60 * 60,
    7 * 60 * 60,
    8 * 60 * 60,
    9 * 60 * 60,
    10 * 60 * 60,
    11 * 60 * 60,
    12 * 60 * 60,
    13 * 60 * 60,
    14 * 60 * 60,
    15 * 60 * 60,
    16 * 60 * 60,
    17 * 60 * 60,
    18 * 60 * 60,
    19 * 60 * 60,
    20 * 60 * 60,
    21 * 60 * 60,
    22 * 60 * 60,
    23 * 60 * 60,
    24 * 60 * 60, // 1D
] as const;

export type DurationUnit = 's' | 'm' | 'h' | 'd';

export const UNIT_MS: Record<DurationUnit, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
};

export type MoneyManagementSystem = 'none' | 'martingale' | 'add' | 'percentage' | 'compound_win' | 'compound_loss';

export const RANGE_ACTIVATION_OPTIONS = [
    { value: 'loss', label: 'After Loss(es)' },
    { value: 'win', label: 'After Win(s)' },
    { value: 'recovery_win', label: 'After Recovery Win(s)' },
    { value: 'drawdown', label: 'After Drawdown' },
    { value: 'total_trades', label: 'After N Trades' },
    { value: 'profit_target', label: 'After Profit Target' },
] as const;

export type RangeActivationTrigger = typeof RANGE_ACTIVATION_OPTIONS[number]['value'];

export interface RangeManagementProgress {
    contract_id: string;
    next_stake: number | null;
    wins?: number;
    losses?: number;
    recovery_wins?: number;
    recovering?: boolean;
    active_steps?: number;
    win_profit?: number;
    loss_amount?: number;
}

export interface RangeStrategyConfig {
    signal_candle_entries?: boolean;
    signal_source_id?: string;
    money_management?: { system: MoneyManagementSystem; parameter: number; activation?: { trigger: RangeActivationTrigger; threshold: number } };
    /** Contract duration configured by the user (whole units + unit). */
    duration_value: number;
    duration_unit: DurationUnit;
    /** Timeframe grid in seconds — entries align to this grid. */
    grid_seconds: number;
    base_stake: number;
    max_stake: number;
    max_layer_stake: number;
    /** Aggregate open buy exposure cap for the whole account. */
    max_open_exposure: number;
    max_daily_loss: number;
    max_trades_per_session: number;
    max_layers: number;
    max_recovery_rounds: number;
    recovery_enabled: boolean;
    recovery_multiplier: number;
    take_profit: number | null;
    stop_loss: number | null;
    /** Absolute UTC deadline after which the session must stop trading. */
    trading_deadline_utc: string | null;
    /** Below-15-minute durations are supervised-mode only (except the one-time bridge). */
    allow_sub_15m_supervised: boolean;
}

/**
 * Per-layer settings snapshot (§3): the authoritative policy owner for this
 * layer's FUTURE purchases. Distinguishes persisted policy (here), mutable
 * progression (`RangeLayerConfig.money_management`) and immutable per-purchase
 * facts (intents/contracts). Legacy layers without a snapshot derive policy
 * from the session strategy — the read path supports both.
 */
export interface LayerSettings {
    /** Contract term for this layer's ordinary entries and continuations. */
    duration_value: number;
    duration_unit: DurationUnit;
    base_stake: number;
    money_management?: RangeStrategyConfig['money_management'];
    /** Individual purchase cap for this layer (0 = inherit session scope). */
    max_trades: number;
    stop_loss: number | null;
    take_profit: number | null;
    max_recovery_rounds?: number;
    recovery_enabled?: boolean;
    recovery_multiplier?: number;
    /** Bumped on every saved edit; stale editors reject against it. */
    settings_revision: number;
}

export interface RangeLayerConfig {
    money_management?: RangeManagementProgress;
    /**
     * Contract ROW ids whose activity chains the operator stopped (per-
     * contract Stop, or a manual sale). At that contract's settlement its
     * chain is severed — no expiry-bound continuation, no replacement —
     * while the layer keeps its own grid cadence. Settled ids self-clean.
     */
    stopped_contracts?: string[];
    /**
     * Per-layer settings snapshot — see LayerSettings. Absent on legacy
     * layers, which inherit the session strategy at read time.
     */
    settings?: LayerSettings;
    symbol: string;
    contract_type: string;
    /** 'CALL'/'PUT' for rise/fall style families; barrier fields where relevant. */
    direction: 'call' | 'put' | 'higher' | 'lower' | 'over' | 'under' | 'even' | 'odd' | 'match' | 'differs';
    barrier: string | null;
    barrier2?: string | null;
    barrier_offset: number | null;
    account_kind: DerivAccountKind;
    deriv_connection_id: string;
    loginid: string;
    currency: string;
}

export interface RangeLayer {
    id: string;
    session_id: string;
    seq: number;
    label: string;
    config: RangeLayerConfig;
    status: RangeLayerStatus;
    /** True only for the one-time Force Sync bridge leg. */
    is_bridge: boolean;
    bridge_target_boundary_utc: string | null;
    /** Manual sale/stop suppression — sold legs must not auto-replace. */
    suppress_auto_replace: boolean;
    boundary_seconds: number;
    next_boundary_utc: string | null;
    last_entry_utc: string | null;
    trade_count: number;
    cumulative_pl: number;
    /** Per-leg recovery round counter (win resets to 0). */
    recovery_level: number;
    generation: number;
    created_at: string;
    updated_at: string;
}

export interface RangeSession {
    id: string;
    user_id: string;
    status: RangeSessionStatus;
    name: string;
    strategy: RangeStrategyConfig;
    /** Fencing generation — bumped on stop/config change; orders recheck it. */
    generation: number;
    permission_epoch: number;
    account_kind: DerivAccountKind;
    deriv_connection_id: string;
    loginid: string;
    currency: string;
    trade_count: number;
    win_count: number;
    loss_count: number;
    cumulative_pl: number;
    session_start_utc: string | null;
    session_end_utc: string | null;
    stop_reason: string | null;
    last_error: string | null;
    created_at: string;
    updated_at: string;
}

export interface RangeEvent {
    id: string;
    session_id: string;
    layer_id: string | null;
    kind: RangeEventKind;
    due_utc: string;
    /** Dedupe key — one pending event per (layer, kind, boundary). */
    dedupe_key: string;
    status: RangeEventStatus;
    attempt: number;
    payload: Record<string, unknown> | null;
    created_at: string;
    updated_at: string;
}

export interface RangeTradeIntent {
    id: string;
    session_id: string;
    layer_id: string;
    /** `${session_id}:${layer_id}:${grid_seconds}:${aligned_epoch}` */
    boundary_id: string;
    attempt_slot: number;
    stake: number;
    is_bridge: boolean;
    status: IntentStatus;
    proposal_id: string | null;
    broker_contract_id: string | null;
    requested_expiry_utc: string | null;
    broker_expiry_utc: string | null;
    submitted_utc: string | null;
    confirmed_utc: string | null;
    error: string | null;
    created_at: string;
    updated_at: string;
}

export interface RangeContract {
    id: string;
    session_id: string;
    layer_id: string;
    intent_id: string | null;
    broker_contract_id: string;
    loginid: string;
    is_virtual: boolean;
    symbol: string;
    contract_type: string;
    currency: string;
    stake: number;
    payout: number | null;
    purchase_time_utc: string | null;
    expiry_time_utc: string | null;
    /** Actual broker expiry — may differ from the grid boundary; recorded. */
    expiry_drift_ms: number | null;
    status: ContractStatus;
    profit: number | null;
    sell_requested: boolean;
    sold_for: number | null;
    sold_utc: string | null;
    created_at: string;
    updated_at: string;
}

export interface RangeSettlement {
    id: string;
    session_id: string;
    layer_id: string;
    contract_row_id: string;
    broker_contract_id: string;
    loginid: string;
    /** Exactly one terminal ledger effect per broker contract + account. */
    status: ContractStatus;
    profit: number;
    settled_utc: string;
    is_manual_sale: boolean;
    created_at: string;
}

export type RangeJournalKind =
    | 'session_started'
    | 'layer_added'
    | 'bridge_planned'
    | 'bridge_executed'
    | 'bridge_skipped'
    | 'entry_planned'
    | 'entry_executed'
    | 'entry_skipped_offgrid'
    | 'buy_outcome_unknown'
    | 'buy_outcome_resolved'
    | 'settlement'
    | 'manual_sell'
    | 'bulk_sell_result'
    | 'recovery'
    | 'tp_hit'
    | 'sl_hit'
    | 'max_trades_hit'
    | 'deadline_reached'
    | 'stop_requested'
    | 'stopped'
    | 'contract_stopped'
    | 'layer_stopped'
    | 'layer_resumed'
    | 'settings_updated'
    | 'scheduler_suspended'
    | 'suspended'
    | 'error'
    | 'incident';

export interface RangeJournalEntry {
    id: string;
    session_id: string;
    layer_id: string | null;
    kind: RangeJournalKind;
    at_utc: string;
    planned_entry_utc: string | null;
    actual_entry_utc: string | null;
    planned_settlement_utc: string | null;
    actual_settlement_utc: string | null;
    broker_contract_id: string | null;
    symbol: string | null;
    grid_seconds: number | null;
    drift_ms: number | null;
    amount: number | null;
    profit: number | null;
    detail: Record<string, unknown> | null;
}

export interface RangeIncident {
    id: string;
    session_id: string | null;
    layer_id: string | null;
    kind: string;
    severity: 'info' | 'warn' | 'critical';
    message: string;
    context: Record<string, unknown> | null;
    at_utc: string;
}

export interface SellResult {
    contract_row_id: string;
    broker_contract_id: string;
    state: SellOutcomeState;
    sold_for: number | null;
    profit: number | null;
    error: string | null;
}

export interface ProcessedEventResult {
    event_id: string;
    kind: RangeEventKind;
    session_id: string;
    layer_id: string | null;
    action: string;
    /** Measured drift/delay data for TIMING_EVIDENCE — never invented. */
    measured?: Record<string, number>;
    error?: string;
}

export interface EntitlementSnapshot {
    subscription_active: boolean;
    trading_enabled: boolean;
    global_new_buys_enabled: boolean;
    autonomous_enabled: boolean;
    min_autonomous_seconds: number;
    permission_epoch: number;
    deriv_token_valid: boolean;
}

export interface AccountSnapshot {
    loginid: string;
    is_virtual: boolean;
    currency: string;
    balance: number;
    /** Sum of stakes of currently open contracts on this account. */
    open_exposure: number;
    open_contract_count: number;
    today_realized_pl: number;
}

export interface RiskViolation {
    code: string;
    message: string;
}

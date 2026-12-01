/**
 * Range Trader — server-side risk gates (MASTER BRIEF §6, §7).
 *
 * Pure evaluation over a snapshot. Every purchase and every intended
 * replacement runs this immediately before order dispatch. The gate is
 * fail-closed: any unknown input blocks the purchase.
 */

import { AccountSnapshot, EntitlementSnapshot, RiskViolation, RangeLayer, RangeSession, RangeManagementProgress } from './types';
import { fromUtcIso, round2 } from './clock';

export interface PurchasePlan {
    stake: number;
    is_bridge: boolean;
    layer: RangeLayer;
    nowMs: number;
    /**
     * Buys for this layer already transmitted but not yet reconciled. They
     * reserve individual cap capacity so concurrent purchases cannot overrun
     * the layer's configured max trades.
     */
    layerInFlightCount?: number;
}

export interface RiskDecision {
    ok: boolean;
    violations: RiskViolation[];
}

/**
 * Aggregate exposure = stakes of already-open contracts + the planned stake.
 * Evaluated across ALL active layers on the selected broker account — not
 * just the currently visible card.
 */
export const evaluateRisk = (
    session: RangeSession,
    plan: PurchasePlan,
    entitlement: EntitlementSnapshot,
    account: AccountSnapshot
): RiskDecision => {
    const v: RiskViolation[] = [];
    const { stake, nowMs } = plan;

    if (!entitlement.subscription_active)
        v.push({ code: 'MEMBERSHIP', message: 'Premium membership is inactive — purchase blocked.' });
    if (!entitlement.trading_enabled)
        v.push({ code: 'TRADING_DISABLED', message: 'Trading is disabled for this account by the administrator.' });
    if (!entitlement.global_new_buys_enabled)
        v.push({ code: 'GLOBAL_PAUSE', message: 'New purchases are globally paused by the administrator.' });
    if (!entitlement.deriv_token_valid)
        v.push({ code: 'DERIV_TOKEN', message: 'Deriv authorization is missing or expired — reauthorization required.' });
    if (entitlement.autonomous_enabled === false && !plan.is_bridge)
        v.push({ code: 'AUTONOMOUS_OFF', message: 'Autonomous trading is currently disabled.' });
    if (plan.layer.generation !== session.generation)
        v.push({ code: 'STALE_GENERATION', message: 'Layer generation is stale — re-load session before purchase.' });

    if (!(stake >= 0.35)) v.push({ code: 'MIN_STAKE', message: 'Stake must be at least 0.35.' });
    if (stake > session.strategy.max_stake + 1e-9)
        v.push({ code: 'MAX_STAKE', message: `Stake ${stake} exceeds max stake ${session.strategy.max_stake}.` });
    if (stake > session.strategy.max_layer_stake + 1e-9)
        v.push({
            code: 'MAX_LAYER_STAKE',
            message: `Stake ${stake} exceeds this layer's stake ceiling ${session.strategy.max_layer_stake}.`,
        });

    const aggregate = round2(account.open_exposure + stake);
    if (aggregate > session.strategy.max_open_exposure + 1e-9)
        v.push({
            code: 'MAX_EXPOSURE',
            message: `Aggregate exposure ${aggregate} would exceed the account cap ${session.strategy.max_open_exposure}.`,
        });

    if (account.balance < stake)
        v.push({ code: 'INSUFFICIENT_FUNDS', message: `Balance ${account.balance} is below the planned stake ${stake}.` });

    const todayLoss = account.today_realized_pl < 0 ? -account.today_realized_pl : 0;
    if (session.strategy.max_daily_loss > 0 && todayLoss >= session.strategy.max_daily_loss)
        v.push({
            code: 'MAX_DAILY_LOSS',
            message: `Realized loss today (${round2(todayLoss)}) reached the daily cap ${session.strategy.max_daily_loss}.`,
        });

    if (session.trade_count >= session.strategy.max_trades_per_session)
        v.push({
            code: 'MAX_TRADES',
            message: `Session trade limit (${session.strategy.max_trades_per_session}) reached.`,
        });

    if (session.strategy.take_profit != null && session.cumulative_pl >= session.strategy.take_profit)
        v.push({ code: 'TAKE_PROFIT', message: 'Session take-profit reached.' });
    if (session.strategy.stop_loss != null && session.cumulative_pl <= -session.strategy.stop_loss)
        v.push({ code: 'STOP_LOSS', message: 'Session stop-loss reached.' });

    // Layer-scoped gates (§4): each layer's own limits pause THAT layer only.
    // Session/account-wide protections above keep their original scope.
    const layerSettings = plan.layer.config.settings;
    if (layerSettings?.max_trades != null && layerSettings.max_trades > 0 &&
        plan.layer.trade_count + (plan.layerInFlightCount ?? 0) >= layerSettings.max_trades)
        v.push({
            code: 'LAYER_MAX_TRADES',
            message: `This layer's trade limit (${layerSettings.max_trades}) reached — its future purchases pause; other layers continue.`,
        });
    if (layerSettings?.take_profit != null && layerSettings.take_profit > 0 &&
        plan.layer.cumulative_pl >= layerSettings.take_profit)
        v.push({ code: 'LAYER_TAKE_PROFIT', message: 'This layer’s take-profit reached — its future purchases pause; other layers continue.' });
    if (layerSettings?.stop_loss != null && layerSettings.stop_loss > 0 &&
        plan.layer.cumulative_pl <= -layerSettings.stop_loss)
        v.push({ code: 'LAYER_STOP_LOSS', message: 'This layer’s stop-loss reached — its future purchases pause; other layers continue.' });

    if (session.session_end_utc) {
        const endMs = fromUtcIso(session.session_end_utc);
        if (Number.isFinite(endMs) && nowMs >= endMs)
            v.push({ code: 'SESSION_DEADLINE', message: 'Session window/deadline reached — no further purchases.' });
    }
    if (session.strategy.trading_deadline_utc) {
        const deadlineMs = fromUtcIso(session.strategy.trading_deadline_utc);
        if (Number.isFinite(deadlineMs) && nowMs >= deadlineMs)
            v.push({ code: 'TRADING_DEADLINE', message: 'Configured trading deadline reached.' });
    }

    // Practice/Live separation is enforced by the server: the plan's layer
    // must match the session's authorized account kind and connection.
    if (plan.layer.config.account_kind !== session.account_kind ||
        plan.layer.config.deriv_connection_id !== session.deriv_connection_id)
        v.push({ code: 'ACCOUNT_MISMATCH', message: 'Layer targets a different account than the session authorizes.' });

    return { ok: v.length === 0, violations: v };
};

/** Recovery stake: per-leg sequence, capped — never presented as guaranteed recovery. */
export const nextRecoveryStake = (
    session: RangeSession,
    currentLayerStake: number,
    lossRounds: number
): number | null => {
    const s = session.strategy;
    if (!s.recovery_enabled) return null;
    if (lossRounds >= s.max_recovery_rounds) return null;
    const stake = round2(currentLayerStake * s.recovery_multiplier);
    if (stake > s.max_layer_stake || stake > s.max_stake) return null;
    return stake;
};

export const nextManagedStake = (
    strategy: RangeSession['strategy'],
    level: number,
    stake: number,
    profit: number,
    won: boolean
): number | null => {
    const management = strategy.money_management;
    if (!management || level > strategy.max_recovery_rounds) return null;
    let next: number;
    switch (management.system) {
        case 'martingale':
            if (won) return null;
            next = strategy.base_stake * management.parameter ** level;
            break;
        case 'add':
            if (won) return null;
            next = strategy.base_stake + management.parameter * level;
            break;
        case 'compound_win':
            if (!won) return null;
            next = stake + Math.max(0, profit);
            break;
        case 'compound_loss':
            if (won) return null;
            next = stake + Math.max(0, -profit);
            break;
        default:
            return null;
    }
    const rounded = round2(next);
    return rounded <= Math.min(strategy.max_stake, strategy.max_layer_stake) ? rounded : null;
};

export const advanceManagedStake = (
    session: RangeSession,
    previous: RangeManagementProgress | undefined,
    contractId: string,
    won: boolean,
    profit: number
): RangeManagementProgress => {
    const strategy = session.strategy;
    const method = strategy.money_management!;
    const activation = method.activation!;
    const recovering = session.cumulative_pl < 0 && (!won || previous?.recovering === true);
    const progress: RangeManagementProgress = {
        contract_id: contractId,
        next_stake: null,
        wins: won ? (previous?.wins ?? 0) + 1 : 0,
        losses: won ? 0 : (previous?.losses ?? 0) + 1,
        recovery_wins: recovering && won ? (previous?.recovery_wins ?? 0) + 1 : 0,
        recovering,
        win_profit: won ? round2((previous?.win_profit ?? 0) + Math.max(0, profit)) : 0,
        loss_amount: won ? 0 : round2((previous?.loss_amount ?? 0) + Math.max(0, -profit)),
        active_steps: 0,
    };
    const values = {
        loss: progress.losses!,
        win: progress.wins!,
        recovery_win: progress.recovery_wins!,
        drawdown: -session.cumulative_pl,
        total_trades: session.win_count + session.loss_count,
        profit_target: session.cumulative_pl,
    };
    if (values[activation.trigger] < activation.threshold) return progress;

    const step = (previous?.active_steps ?? 0) + 1;
    if (step > strategy.max_recovery_rounds) return progress;
    let stake: number | null = null;
    switch (method.system) {
        case 'martingale':
            stake = strategy.base_stake * method.parameter ** step;
            break;
        case 'add':
            stake = strategy.base_stake + method.parameter * step;
            break;
        case 'compound_win':
            stake = strategy.base_stake + (progress.win_profit ?? 0);
            break;
        case 'compound_loss':
            stake = strategy.base_stake + (progress.loss_amount ?? 0);
            break;
        case 'percentage':
            progress.active_steps = step;
            return progress;
        default:
            return progress;
    }
    stake = round2(stake);
    if (stake > Math.min(strategy.max_stake, strategy.max_layer_stake)) return progress;
    progress.active_steps = step;
    progress.next_stake = stake;
    return progress;
};

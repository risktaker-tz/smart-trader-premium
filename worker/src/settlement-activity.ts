export type SettlementRecord = {
    id: string; session_id: string; profit: number; settled_at: string;
    broker_contracts: {
        stake: number | null; status: 'settled' | 'sold'; symbol: string | null; contract_type: string | null;
        bot_sessions: {
            currency: string; status: string; stop_reason: string | null;
            scheduled_entry: string | null; cumulative_pl: number;
            take_profit: number | null; stop_loss: number | null; max_trades: number | null; trade_count: number;
        };
    };
};

type Open = { session_id: string; purchase_time: string | null };
type Intent = { session_id: string; status: string };

const stopMessages: Record<string, string> = {
    take_profit: 'Stopped · take-profit reached',
    stop_loss: 'Stopped · stop-loss reached',
    trade_limit: 'Stopped · trade limit reached',
    max_trades: 'Stopped · trade limit reached',
    manual_stop: 'Stopped by you',
    manual_sale: 'Stopped after resale',
    purchase_control_or_limit: 'Stopped · new entry blocked by permissions or limits',
    buy_outcome_unknown: 'Stopped · purchase outcome needs review',
};
const terminal = new Set(['stopped', 'completed', 'failed', 'cancelled', 'expired']);

function stopMessage(session: SettlementRecord['broker_contracts']['bot_sessions'], tradingLab: boolean) {
    const reason = session.stop_reason ?? '';
    if (tradingLab && reason === 'purchase_control_or_limit') {
        const reached = [
            session.take_profit != null && session.cumulative_pl >= session.take_profit && 'take-profit',
            session.stop_loss != null && session.cumulative_pl <= -session.stop_loss && 'stop-loss',
            session.max_trades != null && session.max_trades > 0 && session.trade_count >= session.max_trades && 'trade limit',
        ].filter(Boolean);
        if (reached.length) return `Stopped · ${reached.join(' and ')} reached`;
    }
    return Object.hasOwn(stopMessages, reason) ? stopMessages[reason] : 'Layer ended · no new trade';
}

export function settlementActivity(rows: SettlementRecord[], open: Open[], intents: Intent[],
    { now = Date.now(), tradingLab = false } = {}) {
    const laterBySession = new Map<string, number>();
    const openBySession = new Map(open.map(row => [row.session_id, Date.parse(row.purchase_time ?? '')]));
    const intentBySession = new Map(intents.map(row => [row.session_id, row.status]));
    return rows.map(row => {
        const contract = row.broker_contracts;
        const session = contract.bot_sessions;
        const settledAt = Date.parse(row.settled_at);
        const newerSettlement = laterBySession.get(row.session_id);
        laterBySession.set(row.session_id, Math.max(newerSettlement ?? 0, settledAt));
        let action: string;
        let nextEntry: string | null = null;
        if ((newerSettlement ?? 0) > settledAt || (openBySession.get(row.session_id) ?? 0) >= settledAt) {
            action = 'Next trade bought';
        } else if (intentBySession.get(row.session_id) === 'unknown') {
            action = 'Next purchase not confirmed';
        } else if (intentBySession.get(row.session_id) === 'in_flight') {
            action = 'Next order processing · awaiting confirmation';
        } else if (terminal.has(session.status)) {
            action = stopMessage(session, tradingLab);
        } else if (session.status === 'stop_requested') {
            action = 'Stopping · no new trade scheduled';
        } else if (session.scheduled_entry && Date.parse(session.scheduled_entry) > now) {
            action = 'Next entry scheduled';
            nextEntry = session.scheduled_entry;
        } else {
            action = 'Waiting for next entry · no purchase confirmed';
        }
        return {
            id: row.id, layer: row.session_id.slice(-8), settledAt: row.settled_at, stake: contract.stake,
            profit: row.profit, layerProfit: session.cumulative_pl, currency: session.currency, symbol: contract.symbol,
            contractType: contract.contract_type, sold: contract.status === 'sold', action, nextEntry,
        };
    });
}

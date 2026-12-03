type DisplayTrade = {
    status: string;
    stake: number;
    profit: number | null;
    purchase_time_utc: string | null;
};

export const isOpenRangeTrade = (trade: DisplayTrade) =>
    ['open', 'unknown', 'buy_outcome_unknown'].includes(trade.status);

export const rangeDrawerDisplay = <T extends DisplayTrade>(trades: T[], baseline: string | null) => {
    const since = baseline ? Date.parse(baseline) : NaN;
    const isAfterReset = (trade: DisplayTrade) =>
        !Number.isFinite(since) || (trade.purchase_time_utc !== null && Date.parse(trade.purchase_time_utc) >= since);
    const counted = trades.filter(isAfterReset);
    const visible = trades.filter(trade => isOpenRangeTrade(trade) || isAfterReset(trade));
    const statistics = {
        total_stake: 0,
        total_payout: 0,
        total_profit: 0,
        number_of_runs: counted.length,
        won_contracts: 0,
        lost_contracts: 0,
    };
    for (const trade of counted) {
        statistics.total_stake += Number(trade.stake);
        if (trade.profit === null) continue;
        const profit = Number(trade.profit);
        statistics.total_payout += Number(trade.stake) + profit;
        statistics.total_profit += profit;
        if ((trade.status === 'won' || trade.status === 'lost' || trade.status === 'sold') && profit > 0) {
            statistics.won_contracts++;
        } else if ((trade.status === 'won' || trade.status === 'lost' || trade.status === 'sold') && profit < 0) {
            statistics.lost_contracts++;
        }
    }
    return { visible, statistics };
};

import { rangeDrawerDisplay } from '../activity-display';

it('clears pre-reset totals and history while retaining actionable positions', () => {
    const baseline = '2026-12-03T12:00:00Z';
    const before = { stake: 10, profit: null, purchase_time_utc: '2026-12-03T11:55:00Z' };
    const old = { ...before, status: 'won', profit: 9 };
    const open = { ...before, status: 'open' };
    const unknown = { ...before, status: 'unknown' };
    const after = { ...before, status: 'lost', profit: -10, purchase_time_utc: baseline };

    const cleared = rangeDrawerDisplay([old, open, unknown], baseline);
    expect(cleared.visible).toEqual([open, unknown]);
    expect(cleared.statistics).toEqual({
        total_stake: 0, total_payout: 0, total_profit: 0, number_of_runs: 0, won_contracts: 0, lost_contracts: 0,
    });
    const resumed = rangeDrawerDisplay([old, open, unknown, after], baseline);
    expect(resumed.visible).toEqual([open, unknown, after]);
    expect(resumed.statistics).toMatchObject({ number_of_runs: 1, total_stake: 10, total_profit: -10, lost_contracts: 1 });
    expect(rangeDrawerDisplay([old, open], null).visible).toEqual([old, open]);
});

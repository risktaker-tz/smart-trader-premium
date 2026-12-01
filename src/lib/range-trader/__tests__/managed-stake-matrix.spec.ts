/**
 * Focused regressions — money-management stake progression on the Range
 * Trader engine (risk.ts). The engine matrix only exercised martingale on a
 * loss trigger; these cover the remaining systems (add, compound_win,
 * compound_loss, percentage), the remaining activation triggers, the
 * max_recovery_rounds cap and the stake-ceiling clamp.
 */
import { advanceManagedStake, nextManagedStake } from '../risk';
import { RangeSession } from '../types';

const makeSession = (overrides: {
    cumulative_pl?: number;
    win_count?: number;
    loss_count?: number;
    max_recovery_rounds?: number;
    max_stake?: number;
    max_layer_stake?: number;
    base_stake?: number;
    money_management?: RangeSession['strategy']['money_management'];
}): RangeSession =>
    ({
        id: 's1',
        user_id: 'u1',
        status: 'waiting_boundary',
        name: 'MM regression',
        generation: 1,
        permission_epoch: 0,
        account_kind: 'practice',
        deriv_connection_id: 'conn1',
        loginid: 'VRX12345',
        currency: 'USD',
        trade_count: 0,
        win_count: overrides.win_count ?? 0,
        loss_count: overrides.loss_count ?? 0,
        cumulative_pl: overrides.cumulative_pl ?? 0,
        session_start_utc: null,
        session_end_utc: null,
        stop_reason: null,
        last_error: null,
        created_at: null as unknown as string,
        updated_at: null as unknown as string,
        strategy: {
            duration_value: 5,
            duration_unit: 'm',
            grid_seconds: 300,
            base_stake: overrides.base_stake ?? 1,
            max_stake: overrides.max_stake ?? 50,
            max_layer_stake: overrides.max_layer_stake ?? 50,
            max_open_exposure: 100,
            max_daily_loss: 1000,
            max_trades_per_session: 100,
            max_layers: 3,
            max_recovery_rounds: overrides.max_recovery_rounds ?? 3,
            recovery_enabled: false,
            recovery_multiplier: 2,
            take_profit: null,
            stop_loss: null,
            trading_deadline_utc: null,
            allow_sub_15m_supervised: false,
            money_management:
                overrides.money_management ??
                ({ system: 'martingale', parameter: 2, activation: { trigger: 'loss', threshold: 1 } } as never),
        },
    }) as never as RangeSession;

describe('nextManagedStake — system semantics', () => {
    test('martingale: progresses only on losses (parameter ** level)', () => {
        const s = makeSession({ money_management: { system: 'martingale', parameter: 2, activation: { trigger: 'loss', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 1, 1, -1, false)).toBe(2);
        expect(nextManagedStake(s.strategy, 2, 1, -1, false)).toBe(4);
        expect(nextManagedStake(s.strategy, 1, 1, 1.95, true)).toBeNull(); // a win resets
    });

    test('add: base + parameter × level on losses', () => {
        const s = makeSession({ base_stake: 1, money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'loss', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 1, 1, -1, false)).toBe(1.5);
        expect(nextManagedStake(s.strategy, 3, 1, -1, false)).toBe(2.5);
        expect(nextManagedStake(s.strategy, 1, 1, 1, true)).toBeNull();
    });

    test('compound_win: stake + accumulated profit on wins', () => {
        const s = makeSession({ money_management: { system: 'compound_win', parameter: 1, activation: { trigger: 'win', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 1, 1, 1.95, true)).toBe(2.95);
        expect(nextManagedStake(s.strategy, 1, 1, -1, false)).toBeNull();
    });

    test('compound_loss: stake + accumulated loss on losses', () => {
        const s = makeSession({ money_management: { system: 'compound_loss', parameter: 1, activation: { trigger: 'loss', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 1, 2, -2, false)).toBe(4);
        expect(nextManagedStake(s.strategy, 1, 2, 2, true)).toBeNull();
    });

    test('percentage: never progresses via nextManagedStake (stake derives from balance in the engine)', () => {
        const s = makeSession({ money_management: { system: 'percentage', parameter: 2, activation: { trigger: 'loss', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 1, 1, -1, false)).toBeNull();
    });

    test('a level beyond max_recovery_rounds and a stake above the ceilings both return null', () => {
        const s = makeSession({ max_recovery_rounds: 2, money_management: { system: 'martingale', parameter: 2, activation: { trigger: 'loss', threshold: 1 } } });
        expect(nextManagedStake(s.strategy, 3, 1, -1, false)).toBeNull();
        const capped = makeSession({
            max_stake: 5,
            max_layer_stake: 5,
            money_management: { system: 'martingale', parameter: 10, activation: { trigger: 'loss', threshold: 1 } },
        });
        expect(nextManagedStake(capped.strategy, 1, 1, -1, false)).toBeNull(); // 10 > min(5,5)
    });
});

describe('advanceManagedStake — activation triggers and ceilings', () => {
    test('add system on a loss trigger while in drawdown: first loss starts step 1 at base + parameter', () => {
        const s = makeSession({ base_stake: 1, cumulative_pl: -2, money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'loss', threshold: 1 } } });
        const p = advanceManagedStake(s, undefined, 'c1', false, -1);
        expect(p.recovering).toBe(true);
        expect(p.active_steps).toBe(1);
        expect(p.next_stake).toBe(1.5);
    });

    test('threshold below the trigger keeps the counter without a stake step', () => {
        const s = makeSession({ base_stake: 1, money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'loss', threshold: 2 } } });
        const p = advanceManagedStake(s, undefined, 'c1', false, -1);
        expect(p.losses).toBe(1);
        expect(p.active_steps).toBe(0);
        expect(p.next_stake).toBeNull();
    });

    test('win trigger with compound_win: profit accumulates into the next stake', () => {
        const s = makeSession({ base_stake: 1, money_management: { system: 'compound_win', parameter: 1, activation: { trigger: 'win', threshold: 1 } } });
        const first = advanceManagedStake(s, undefined, 'c1', true, 1.95);
        expect(first.wins).toBe(1);
        expect(first.win_profit).toBe(1.95);
        const second = advanceManagedStake(s, first, 'c2', true, 1.95);
        expect(second.win_profit).toBe(3.9);
        expect(second.next_stake).toBe(4.9); // base 1 + 3.9
    });

    test('recovery_win counts consecutive wins while recovering and resets when out of drawdown', () => {
        const s = makeSession({ base_stake: 1, cumulative_pl: -2, money_management: { system: 'martingale', parameter: 2, activation: { trigger: 'recovery_win', threshold: 1 } } });
        const loss = advanceManagedStake(s, undefined, 'c1', false, -1);
        expect(loss.recovering).toBe(true);
        const win = advanceManagedStake(s, loss, 'c2', true, 1.95);
        expect(win.recovering).toBe(true);
        expect(win.recovery_wins).toBe(1);
        const out = makeSession({ base_stake: 1, cumulative_pl: 5, money_management: { system: 'martingale', parameter: 2, activation: { trigger: 'recovery_win', threshold: 1 } } });
        const reset = advanceManagedStake(out, win, 'c3', true, 1.95);
        expect(reset.recovering).toBe(false);
        expect(reset.recovery_wins).toBe(0);
    });

    test('drawdown trigger: activation derives from cumulative_pl, not the trade outcome', () => {
        const s = makeSession({ cumulative_pl: -6, money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'drawdown', threshold: 5 } } });
        const p = advanceManagedStake(s, undefined, 'c1', false, -1);
        expect(p.active_steps).toBe(1);
        expect(p.next_stake).toBe(1.5);
    });

    test('total_trades and profit_target triggers activate from the session counters', () => {
        const trades = makeSession({
            win_count: 4,
            loss_count: 1,
            money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'total_trades', threshold: 5 } },
        });
        expect(advanceManagedStake(trades, undefined, 'c1', true, 1).active_steps).toBe(1);
        const target = makeSession({
            cumulative_pl: 10,
            money_management: { system: 'compound_win', parameter: 1, activation: { trigger: 'profit_target', threshold: 10 } },
        });
        const p = advanceManagedStake(target, undefined, 'c1', true, 1);
        expect(p.active_steps).toBe(1);
        expect(p.next_stake).toBe(2); // base 1 + win_profit accumulated in this progression (1)
    });

    test('a stake above the ceilings is refused (no next_stake) and steps beyond max_recovery_rounds stop', () => {
        const capped = makeSession({
            max_stake: 5,
            max_layer_stake: 5,
            base_stake: 1,
            money_management: { system: 'martingale', parameter: 8, activation: { trigger: 'loss', threshold: 1 } },
        });
        expect(advanceManagedStake(capped, undefined, 'c1', false, -1).next_stake).toBeNull();
        const limited = makeSession({
            max_recovery_rounds: 1,
            money_management: { system: 'add', parameter: 0.5, activation: { trigger: 'loss', threshold: 1 } },
        });
        const first = advanceManagedStake(limited, undefined, 'c1', false, -1);
        expect(first.next_stake).toBe(1.5);
        expect(advanceManagedStake(limited, first, 'c2', false, -1).active_steps).toBe(0);
    });
});

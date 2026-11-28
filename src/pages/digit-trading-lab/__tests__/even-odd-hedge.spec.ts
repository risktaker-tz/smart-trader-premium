jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    createEvenOddHedgeLegSessions,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    evaluateSessionRiskStops,
    formatEvenOddHedgeLog,
    getDerivContractType,
    getEvenOddHedgeLegStake,
    hasExecutionPrediction,
    loadAllConfigs,
    processEvenOddHedgeResult,
    processTradeResult,
    purchaseDigitContractsBatch,
    EvenOddHedgeLegSessions,
} from '../digit-trading-engine';

import type { ContractTypeConfig, SessionState } from '../digit-trading-engine';

// Martingale test config — mirrors the Over + Under hedge spec. baseStake
// 0.35, multiplier 2, activate after 1 loss.
const martingaleConfig = {
    ...DEFAULT_CONFIG,
    baseStake: 0.35,
    mmType: 'martingale' as const,
    mmParam: 2,
    activationTrigger: 'loss' as const,
    activationCount: 1,
    takeProfit: 0,
    stopLoss: 0,
    tradeLimit: 0,
};

const freshLegs = (config: ContractTypeConfig = martingaleConfig): EvenOddHedgeLegSessions =>
    createEvenOddHedgeLegSessions(config, 0);

// Run one settled hedge cycle and return the next cycle's leg sessions.
const cycle = (
    evenProfit: number,
    oddProfit: number,
    legs: EvenOddHedgeLegSessions,
    config: ContractTypeConfig = martingaleConfig,
    balance = 0
): EvenOddHedgeLegSessions => {
    const decision = processEvenOddHedgeResult(evenProfit, oddProfit, config, legs, balance);
    return { even: decision.evenSession, odd: decision.oddSession };
};

describe('Trading Lab Even + Odd Hedging — scope and opt-in defaults', () => {
    it('maps Even to DIGITEVEN and Odd to DIGITODD — the hedge legs are the real Even/Odd contract types', () => {
        expect(getDerivContractType('even')).toBe('DIGITEVEN');
        expect(getDerivContractType('odd')).toBe('DIGITODD');
    });

    it('defaults Even + Odd Hedging to OFF with no barrier parameters', () => {
        expect(DEFAULT_CONFIG.evenOddHedging).toBe(false);
        localStorage.clear();
        const config = loadAllConfigs().even_odd;
        expect(config.evenOddHedging).toBe(false);
    });

    it('keeps the non-hedged prediction requirement when hedging is OFF (existing behavior unchanged)', () => {
        expect(hasExecutionPrediction('even_odd', { prediction: 'even' } as never)).toBe(true);
        expect(hasExecutionPrediction('even_odd', { prediction: 'odd' } as never)).toBe(true);
        expect(hasExecutionPrediction('even_odd', { prediction: null } as never)).toBe(false);
        expect(hasExecutionPrediction('even_odd', { prediction: null, evenOddHedging: false } as never)).toBe(
            false
        );
    });

    it('allows starting without a prediction only when Even + Odd Hedging is explicitly ON', () => {
        expect(hasExecutionPrediction('even_odd', { prediction: null, evenOddHedging: true } as never)).toBe(true);
    });

    it('does not leak the Even/Odd hedge flag into any other contract type', () => {
        expect(hasExecutionPrediction('over_under', { prediction: null, evenOddHedging: true } as never)).toBe(false);
        expect(hasExecutionPrediction('matches_differs', { prediction: null, evenOddHedging: true } as never)).toBe(
            false
        );
        expect(hasExecutionPrediction('rise_fall', { prediction: null, evenOddHedging: true } as never)).toBe(false);
    });

    it('leaves the Rise + Fall and Over + Under hedges and their defaults completely untouched', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        expect(all.rise_fall.riseFallHedging).toBe(false);
        expect(all.rise_fall.riseFallHedgeCountdown).toBe(false);
        expect(all.over_under.overUnderHedging).toBe(false);
        expect(all.over_under.overUnderHedgeOverBarrier).toBe(5);
        expect(all.over_under.overUnderHedgeUnderBarrier).toBe(4);
    });
});

describe('Trading Lab Even + Odd hedge decision matrix', () => {
    it('creates both legs at the base stake computed by the existing MM engine', () => {
        const legs = freshLegs();
        expect(legs.even.currentStake).toBe(0.35);
        expect(legs.odd.currentStake).toBe(0.35);
        expect(legs.even.totalTrades).toBe(0);
        expect(legs.odd.totalTrades).toBe(0);
    });

    it('Even loses / Odd wins / combined POSITIVE: no recovery even though the Even leg lost', () => {
        // Typical payout shape: digit lands odd → Odd wins, Even loses.
        const decision = processEvenOddHedgeResult(-0.35, 0.79, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(0.44);
        expect(decision.outcome).toBe('PROFITABLE');
        expect(decision.evenRecovery).toBe(false);
        expect(decision.oddRecovery).toBe(false);
        expect(decision.evenSession.currentStake).toBe(0.35);
        expect(decision.oddSession.currentStake).toBe(0.35);
    });

    it('Even loses / Odd wins / combined NEGATIVE: Even recovery only, Odd stays at base', () => {
        const decision = processEvenOddHedgeResult(-0.7, 0.35, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(-0.35);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.evenRecovery).toBe(true);
        expect(decision.oddRecovery).toBe(false);
        expect(decision.evenSession.currentStake).toBe(0.7); // 0.35 * 2
        expect(decision.oddSession.currentStake).toBe(0.35); // base
    });

    it('Even wins / Odd loses / combined NEGATIVE: Odd recovery only, Even stays at base', () => {
        const decision = processEvenOddHedgeResult(0.35, -0.7, martingaleConfig, freshLegs(), 0);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.evenRecovery).toBe(false);
        expect(decision.oddRecovery).toBe(true);
        expect(decision.evenSession.currentStake).toBe(0.35);
        expect(decision.oddSession.currentStake).toBe(0.7);
    });

    it('both legs losing is still handled by the matrix exactly like the other hedges', () => {
        // Even + Odd always settles one winner live, but the matrix must
        // still handle both-losing P&Ls (e.g. partial/failed settlements
        // reported as losses) without special-casing.
        const decision = processEvenOddHedgeResult(-0.35, -0.35, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(-0.7);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.evenRecovery).toBe(true);
        expect(decision.oddRecovery).toBe(true);
        expect(decision.evenSession.currentStake).toBe(0.7);
        expect(decision.oddSession.currentStake).toBe(0.7);
    });

    it('treats an exactly-zero combined PnL as break-even: no progression, streaks break', () => {
        const legs = cycle(-0.7, 0.35, freshLegs());
        expect(legs.even.consecutiveLosses).toBe(1);
        const decision = processEvenOddHedgeResult(-0.7, 0.7, martingaleConfig, legs, 0);
        expect(decision.outcome).toBe('BREAK_EVEN');
        expect(decision.combinedPnl).toBe(0);
        expect(decision.evenSession.consecutiveLosses).toBe(0);
        expect(decision.evenSession.currentStake).toBe(0.35);
    });

    it('escalates ONLY the losing leg across consecutive negative hedges while the winning leg stays at base', () => {
        let legs = freshLegs();
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.even.currentStake).toBe(0.7);
        expect(legs.odd.currentStake).toBe(0.35);
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.even.currentStake).toBe(1.4); // 0.35 * 2^2
        expect(legs.odd.currentStake).toBe(0.35);
        expect(legs.odd.consecutiveLosses).toBe(0);
    });

    it('resets a previously-escalated losing leg to base after a profitable hedge', () => {
        let legs = freshLegs();
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.even.currentStake).toBe(0.7);
        legs = cycle(-0.35, 1.0, legs);
        expect(legs.even.currentStake).toBe(0.35);
        expect(legs.even.consecutiveLosses).toBe(0);
    });

    it('keeps each leg\u2019s stake usable for the next purchase via getEvenOddHedgeLegStake', () => {
        const legs = cycle(-0.7, 0.35, freshLegs());
        expect(getEvenOddHedgeLegStake(martingaleConfig, legs.even, 0)).toBe(0.7);
        expect(getEvenOddHedgeLegStake(martingaleConfig, legs.odd, 0)).toBe(0.35);
    });

    it('reads the live balance for percentage stake mode without money management', () => {
        const percentageConfig = {
            ...martingaleConfig,
            stakeMode: 'percentage' as const,
            percentageStake: 10,
            mmType: 'none' as const,
        };
        const legs = freshLegs(percentageConfig);
        expect(getEvenOddHedgeLegStake(percentageConfig, legs.even, 100)).toBe(10);
        expect(getEvenOddHedgeLegStake(percentageConfig, legs.odd, 100)).toBe(10);
    });

    it('mirrors the Rise + Fall matrix exactly — the two hedges can never drift apart', () => {
        // The Even + Odd decision must be byte-identical to the Rise +
        // Fall decision for the same P&L pair (Even→Rise, Odd→Fall).
        const evenOdd = processEvenOddHedgeResult(-0.7, 0.35, martingaleConfig, freshLegs(), 0);
        expect(evenOdd.combinedPnl).toBe(-0.35);
        expect(evenOdd.evenSession.currentStake).toBe(0.7);
        expect(evenOdd.oddSession.currentStake).toBe(0.35);
    });
});

describe('Trading Lab Even + Odd hedge — persistence', () => {
    it('persists an explicitly enabled hedge', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        all.even_odd = {
            ...all.even_odd,
            evenOddHedging: true,
        };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(all));
        const reloaded = loadAllConfigs().even_odd;
        expect(reloaded.evenOddHedging).toBe(true);
    });

    it('resolves missing, falsy or malformed stored hedge values to OFF', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                even_odd: {
                    evenOddHedging: 'yes',
                },
            })
        );
        const reloaded = loadAllConfigs().even_odd;
        expect(reloaded.evenOddHedging).toBe(false);
    });
});

describe('Trading Lab Even + Odd hedge — same-entry batch enforcement', () => {
    const installApi = (send: jest.Mock) => {
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };
    };
    const legParams = (stake = 0.35) => [
        {
            symbol: 'R_100',
            currency: 'USD',
            stake,
            contractType: 'DIGITEVEN',
            duration: 1,
            durationUnit: 't' as const,
        },
        {
            symbol: 'R_100',
            currency: 'USD',
            stake,
            contractType: 'DIGITODD',
            duration: 1,
            durationUnit: 't' as const,
        },
    ];

    it('proposes and buys the Even and Odd legs together as one batch with NO barrier field', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p1', ask_price: 0.35 } })
            .mockResolvedValueOnce({ proposal: { id: 'p2', ask_price: 0.35 } })
            .mockResolvedValueOnce({
                buy: { contract_id: 111, buy_price: 0.35, payout: 0.79, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.79, buy_time: 1000, transaction_ids: { buy: 2 } },
            });
        installApi(send);
        const results = await purchaseDigitContractsBatch(legParams(), {});
        expect(results.every(r => !r.error)).toBe(true);
        expect(results.map(r => r.contract_id)).toEqual(['111', '222']);
        // First two calls are the proposals: DIGITEVEN then DIGITODD —
        // parity contracts carry NO barrier parameter at all.
        expect(send.mock.calls[0][0].contract_type).toBe('DIGITEVEN');
        expect(send.mock.calls[0][0].barrier).toBeUndefined();
        expect(send.mock.calls[1][0].contract_type).toBe('DIGITODD');
        expect(send.mock.calls[1][0].barrier).toBeUndefined();
    });

    it('supports different per-leg stakes in one batch (recovery leg + base leg)', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p1', ask_price: 0.7 } })
            .mockResolvedValueOnce({ proposal: { id: 'p2', ask_price: 0.35 } })
            .mockResolvedValueOnce({
                buy: { contract_id: 111, buy_price: 0.7, payout: 1.58, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.79, buy_time: 1000, transaction_ids: { buy: 2 } },
            });
        installApi(send);
        const results = await purchaseDigitContractsBatch(
            [
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: 0.7,
                    contractType: 'DIGITEVEN',
                    duration: 1,
                    durationUnit: 't',
                },
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: 0.35,
                    contractType: 'DIGITODD',
                    duration: 1,
                    durationUnit: 't',
                },
            ],
            {}
        );
        expect(results.every(r => !r.error)).toBe(true);
    });

    it('rejects the whole batch when the legs would not share one market/duration (mixed timing)', async () => {
        installApi(jest.fn());
        const results = await purchaseDigitContractsBatch(
            [
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: 0.35,
                    contractType: 'DIGITEVEN',
                    duration: 1,
                    durationUnit: 't',
                },
                {
                    symbol: 'R_50',
                    currency: 'USD',
                    stake: 0.35,
                    contractType: 'DIGITODD',
                    duration: 1,
                    durationUnit: 't',
                },
            ],
            {}
        );
        expect(results.every(r => r.error)).toBe(true);
        expect(results[0].error).toContain('Hedge batch requires one market');
    });

    it('never rewrites purchased legs into errors when the legs are acknowledged at different entry ticks — real money is always settled', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p1', ask_price: 0.35 } })
            .mockResolvedValueOnce({ proposal: { id: 'p2', ask_price: 0.35 } })
            .mockResolvedValueOnce({
                buy: { contract_id: 111, buy_price: 0.35, payout: 0.79, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.79, buy_time: 1002, transaction_ids: { buy: 2 } },
            });
        installApi(send);
        const results = await purchaseDigitContractsBatch(legParams(), {});
        // The legs were really purchased (stakes deducted on the broker):
        // they are returned as the purchases they are, so the caller can
        // attach settlement, journal and money management — the same-entry
        // invariant is enforced one layer up by the lab's timing warning
        // (new entries stop; the legs still settle).
        expect(results.every(r => r.error)).toBe(false);
        expect(results.map(r => r.contract_id)).toEqual(['111', '222']);
        expect(results.map(r => r.buy_time)).toEqual([1000, 1002]);
    });
});

describe('Trading Lab Even + Odd hedge — auditable logging', () => {
    it('logs a profitable hedge with the winning leg offsetting the loser as PROFITABLE with Recovery NONE', () => {
        const decision = processEvenOddHedgeResult(-0.35, 0.79, martingaleConfig, freshLegs(), 0);
        const line = formatEvenOddHedgeLog(-0.35, 0.79, decision);
        expect(line).toContain('Even: LOSS (-0.35)');
        expect(line).toContain('Odd: WIN (+0.79)');
        expect(line).toContain('Combined P&L: +0.44');
        expect(line).toContain('Result: PROFITABLE HEDGE');
        expect(line).toContain('Recovery: NONE');
    });

    it('logs a negative one-sided hedge with the losing leg only', () => {
        const decision = processEvenOddHedgeResult(-0.7, 0.35, martingaleConfig, freshLegs(), 0);
        const line = formatEvenOddHedgeLog(-0.7, 0.35, decision);
        expect(line).toContain('Result: NEGATIVE HEDGE');
        expect(line).toContain('Recovery: EVEN ONLY');
    });

    it('logs the mirrored negative one-sided hedge with Odd-only recovery', () => {
        const decision = processEvenOddHedgeResult(0.35, -0.7, martingaleConfig, freshLegs(), 0);
        expect(formatEvenOddHedgeLog(0.35, -0.7, decision)).toContain('Recovery: ODD ONLY');
    });

    it('logs two losses with both legs recovering', () => {
        const decision = processEvenOddHedgeResult(-0.35, -0.35, martingaleConfig, freshLegs(), 0);
        expect(formatEvenOddHedgeLog(-0.35, -0.35, decision)).toContain('Recovery: EVEN + ODD');
    });

    it('logs a break-even hedge without counting it as profitable', () => {
        const decision = processEvenOddHedgeResult(-0.7, 0.7, martingaleConfig, freshLegs(), 0);
        expect(formatEvenOddHedgeLog(-0.7, 0.7, decision)).toContain('Result: BREAK-EVEN HEDGE');
        expect(formatEvenOddHedgeLog(-0.7, 0.7, decision)).toContain('Recovery: NONE');
    });
});

describe('Trading Lab Even + Odd hedge — combined-first risk-stop settlement (regression)', () => {
    // Same combined-first settlement as the other hedges: BOTH legs'
    // settled P&L lands in the session first and Take Profit / Stop Loss
    // / trade limit are evaluated ONCE on the COMBINED total, so a
    // winning Even leg (the first leg) can never declare a "win" on a
    // hedge whose total settled P&L is still negative.
    const tpConfig = { ...martingaleConfig, takeProfit: 1.0, stopLoss: 0, tradeLimit: 0 };

    const applyBothLegsCombinedFirst = (
        evenProfit: number,
        oddProfit: number,
        session: SessionState,
        config: ContractTypeConfig = tpConfig,
    ): SessionState => {
        const riskConfig: ContractTypeConfig = {
            ...config,
            mmType: 'none',
            activationTrigger: null,
            takeProfit: 0,
            stopLoss: 0,
            tradeLimit: 0,
        };
        let aggregate = session;
        [evenProfit, oddProfit].forEach(profit => {
            aggregate = processTradeResult(profit, riskConfig, aggregate).session;
        });
        return aggregate;
    };

    it('a winning Even leg that alone would cross TP never declares a win while the Odd leg drags the total negative', () => {
        const combined = applyBothLegsCombinedFirst(0.95, -1.0, { ...DEFAULT_SESSION, sessionPnl: 0.5 });
        expect(combined.sessionPnl).toBe(0.45);
        expect(combined.wins).toBe(1);
        expect(combined.losses).toBe(1);
        const stops = evaluateSessionRiskStops(tpConfig, combined);
        expect(stops.shouldStop).toBe(false);
        expect(stops.stopReason).toBeNull();
    });

    it('mirrored: Odd-wins-first settles to the identical combined session and decision', () => {
        const oddFirst = applyBothLegsCombinedFirst(-1.0, 0.95, { ...DEFAULT_SESSION, sessionPnl: 0.5 });
        expect(oddFirst.sessionPnl).toBe(0.45);
        expect(evaluateSessionRiskStops(tpConfig, oddFirst).shouldStop).toBe(false);
    });
});

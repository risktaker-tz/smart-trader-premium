jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    createOverUnderHedgeLegSessions,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    evaluateSessionRiskStops,
    formatOverUnderHedgeLog,
    getDerivContractType,
    getOverUnderHedgeLegStake,
    hasExecutionPrediction,
    loadAllConfigs,
    processOverUnderHedgeResult,
    processTradeResult,
    purchaseDigitContractsBatch,
    OverUnderHedgeLegSessions,
} from '../digit-trading-engine';

import type { ContractTypeConfig, SessionState } from '../digit-trading-engine';

// Martingale test config — mirrors the Rise + Fall hedge spec. baseStake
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

const freshLegs = (config: ContractTypeConfig = martingaleConfig): OverUnderHedgeLegSessions =>
    createOverUnderHedgeLegSessions(config, 0);

// Run one settled hedge cycle and return the next cycle's leg sessions.
const cycle = (
    overProfit: number,
    underProfit: number,
    legs: OverUnderHedgeLegSessions,
    config: ContractTypeConfig = martingaleConfig,
    balance = 0
): OverUnderHedgeLegSessions => {
    const decision = processOverUnderHedgeResult(overProfit, underProfit, config, legs, balance);
    return { over: decision.overSession, under: decision.underSession };
};

describe('Trading Lab Over + Under Hedging — scope and opt-in defaults', () => {
    it('maps Over to DIGITOVER and Under to DIGITUNDER — the hedge legs are the real Over/Under contract types', () => {
        expect(getDerivContractType('over')).toBe('DIGITOVER');
        expect(getDerivContractType('under')).toBe('DIGITUNDER');
    });

    it('defaults Over + Under Hedging to OFF with the default barriers Over 5 and Under 4', () => {
        expect(DEFAULT_CONFIG.overUnderHedging).toBe(false);
        expect(DEFAULT_CONFIG.overUnderHedgeOverBarrier).toBe(5);
        expect(DEFAULT_CONFIG.overUnderHedgeUnderBarrier).toBe(4);
        localStorage.clear();
        const config = loadAllConfigs().over_under;
        expect(config.overUnderHedging).toBe(false);
        expect(config.overUnderHedgeOverBarrier).toBe(5);
        expect(config.overUnderHedgeUnderBarrier).toBe(4);
    });

    it('keeps the non-hedged prediction requirement when hedging is OFF (existing behavior unchanged)', () => {
        expect(hasExecutionPrediction('over_under', { prediction: 'over' } as never)).toBe(true);
        expect(hasExecutionPrediction('over_under', { prediction: 'under' } as never)).toBe(true);
        expect(hasExecutionPrediction('over_under', { prediction: null } as never)).toBe(false);
        expect(hasExecutionPrediction('over_under', { prediction: null, overUnderHedging: false } as never)).toBe(
            false
        );
    });

    it('allows starting without a prediction only when Over + Under Hedging is explicitly ON', () => {
        expect(hasExecutionPrediction('over_under', { prediction: null, overUnderHedging: true } as never)).toBe(true);
    });

    it('does not leak the Over/Under hedge flag into any other contract type', () => {
        expect(hasExecutionPrediction('even_odd', { prediction: null, overUnderHedging: true } as never)).toBe(false);
        expect(hasExecutionPrediction('matches_differs', { prediction: null, overUnderHedging: true } as never)).toBe(
            false
        );
    });

    it('leaves the Rise + Fall hedge and its defaults completely untouched', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        expect(all.rise_fall.riseFallHedging).toBe(false);
        expect(all.rise_fall.riseFallHedgeCountdown).toBe(false);
    });
});

describe('Trading Lab Over + Under hedge decision matrix', () => {
    it('creates both legs at the base stake computed by the existing MM engine', () => {
        const legs = freshLegs();
        expect(legs.over.currentStake).toBe(0.35);
        expect(legs.under.currentStake).toBe(0.35);
        expect(legs.over.totalTrades).toBe(0);
        expect(legs.under.totalTrades).toBe(0);
    });

    it('Over loses / Under wins / combined POSITIVE: no recovery even though the Over leg lost', () => {
        // Typical payout shape: digit 3 → Under 4 wins, Over 5 loses.
        const decision = processOverUnderHedgeResult(-0.35, 0.63, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(0.28);
        expect(decision.outcome).toBe('PROFITABLE');
        expect(decision.overRecovery).toBe(false);
        expect(decision.underRecovery).toBe(false);
        expect(decision.overSession.currentStake).toBe(0.35);
        expect(decision.underSession.currentStake).toBe(0.35);
    });

    it('Over loses / Under wins / combined NEGATIVE: Over recovery only, Under stays at base', () => {
        const decision = processOverUnderHedgeResult(-0.7, 0.35, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(-0.35);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.overRecovery).toBe(true);
        expect(decision.underRecovery).toBe(false);
        expect(decision.overSession.currentStake).toBe(0.7); // 0.35 * 2
        expect(decision.underSession.currentStake).toBe(0.35); // base
    });

    it('Over wins / Under loses / combined NEGATIVE: Under recovery only, Over stays at base', () => {
        const decision = processOverUnderHedgeResult(0.35, -0.7, martingaleConfig, freshLegs(), 0);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.overRecovery).toBe(false);
        expect(decision.underRecovery).toBe(true);
        expect(decision.overSession.currentStake).toBe(0.35);
        expect(decision.underSession.currentStake).toBe(0.7);
    });

    it('both legs lose (digit 4 or 5 with the default barriers): BOTH legs advance', () => {
        const decision = processOverUnderHedgeResult(-0.35, -0.35, martingaleConfig, freshLegs(), 0);
        expect(decision.combinedPnl).toBe(-0.7);
        expect(decision.outcome).toBe('NEGATIVE');
        expect(decision.overRecovery).toBe(true);
        expect(decision.underRecovery).toBe(true);
        expect(decision.overSession.currentStake).toBe(0.7);
        expect(decision.underSession.currentStake).toBe(0.7);
    });

    it('treats an exactly-zero combined PnL as break-even: no progression, streaks break', () => {
        const legs = cycle(-0.7, 0.35, freshLegs());
        expect(legs.over.consecutiveLosses).toBe(1);
        const decision = processOverUnderHedgeResult(-0.7, 0.7, martingaleConfig, legs, 0);
        expect(decision.outcome).toBe('BREAK_EVEN');
        expect(decision.combinedPnl).toBe(0);
        expect(decision.overSession.consecutiveLosses).toBe(0);
        expect(decision.overSession.currentStake).toBe(0.35);
    });

    it('escalates ONLY the losing leg across consecutive negative hedges while the winning leg stays at base', () => {
        let legs = freshLegs();
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.over.currentStake).toBe(0.7);
        expect(legs.under.currentStake).toBe(0.35);
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.over.currentStake).toBe(1.4); // 0.35 * 2^2
        expect(legs.under.currentStake).toBe(0.35);
        expect(legs.under.consecutiveLosses).toBe(0);
    });

    it('resets a previously-escalated losing leg to base after a profitable hedge', () => {
        let legs = freshLegs();
        legs = cycle(-0.7, 0.35, legs);
        expect(legs.over.currentStake).toBe(0.7);
        legs = cycle(-0.35, 1.0, legs);
        expect(legs.over.currentStake).toBe(0.35);
        expect(legs.over.consecutiveLosses).toBe(0);
    });

    it('keeps each leg\u2019s stake usable for the next purchase via getOverUnderHedgeLegStake', () => {
        const legs = cycle(-0.7, 0.35, freshLegs());
        expect(getOverUnderHedgeLegStake(martingaleConfig, legs.over, 0)).toBe(0.7);
        expect(getOverUnderHedgeLegStake(martingaleConfig, legs.under, 0)).toBe(0.35);
    });

    it('reads the live balance for percentage stake mode without money management', () => {
        const percentageConfig = {
            ...martingaleConfig,
            stakeMode: 'percentage' as const,
            percentageStake: 10,
            mmType: 'none' as const,
        };
        const legs = freshLegs(percentageConfig);
        expect(getOverUnderHedgeLegStake(percentageConfig, legs.over, 100)).toBe(10);
        expect(getOverUnderHedgeLegStake(percentageConfig, legs.under, 100)).toBe(10);
    });
});

describe('Trading Lab Over + Under hedge — persistence and barrier normalization', () => {
    it('persists an explicitly enabled hedge and clamps the barriers to the Deriv ranges', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        all.over_under = {
            ...all.over_under,
            overUnderHedging: true,
            overUnderHedgeOverBarrier: 99,
            overUnderHedgeUnderBarrier: -3,
        };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(all));
        const reloaded = loadAllConfigs().over_under;
        expect(reloaded.overUnderHedging).toBe(true);
        expect(reloaded.overUnderHedgeOverBarrier).toBe(8); // clamped 0–8
        expect(reloaded.overUnderHedgeUnderBarrier).toBe(1); // clamped 1–9
    });

    it('resolves missing, falsy or malformed stored hedge values to OFF with the default barriers', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: {
                    overUnderHedging: 'yes',
                    overUnderHedgeOverBarrier: 'NaN',
                    overUnderHedgeUnderBarrier: undefined,
                },
            })
        );
        const reloaded = loadAllConfigs().over_under;
        expect(reloaded.overUnderHedging).toBe(false);
        expect(reloaded.overUnderHedgeOverBarrier).toBe(5);
        expect(reloaded.overUnderHedgeUnderBarrier).toBe(4);
    });

    it('preserves user-configured non-default barriers', () => {
        localStorage.clear();
        localStorage.setItem(
            'digit_trading_lab_config',
            JSON.stringify({
                over_under: { overUnderHedging: true, overUnderHedgeOverBarrier: 2, overUnderHedgeUnderBarrier: 7 },
            })
        );
        const reloaded = loadAllConfigs().over_under;
        expect(reloaded.overUnderHedgeOverBarrier).toBe(2);
        expect(reloaded.overUnderHedgeUnderBarrier).toBe(7);
    });
});

describe('Trading Lab Over + Under hedge — same-entry batch enforcement', () => {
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
            contractType: 'DIGITOVER',
            barrier: 5,
            duration: 1,
            durationUnit: 't' as const,
        },
        {
            symbol: 'R_100',
            currency: 'USD',
            stake,
            contractType: 'DIGITUNDER',
            barrier: 4,
            duration: 1,
            durationUnit: 't' as const,
        },
    ];

    it('proposes and buys the Over and Under legs together as one batch with their barriers', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p1', ask_price: 0.35 } })
            .mockResolvedValueOnce({ proposal: { id: 'p2', ask_price: 0.35 } })
            .mockResolvedValueOnce({
                buy: { contract_id: 111, buy_price: 0.35, payout: 0.84, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.84, buy_time: 1000, transaction_ids: { buy: 2 } },
            });
        installApi(send);
        const results = await purchaseDigitContractsBatch(legParams(), {});
        expect(results.every(r => !r.error)).toBe(true);
        expect(results.map(r => r.contract_id)).toEqual(['111', '222']);
        // First two calls are the proposals: DIGITOVER (barrier 5) then
        // DIGITUNDER (barrier 4) — both legs carry their own barrier.
        expect(send.mock.calls[0][0].contract_type).toBe('DIGITOVER');
        expect(send.mock.calls[0][0].barrier).toBe('5');
        expect(send.mock.calls[1][0].contract_type).toBe('DIGITUNDER');
        expect(send.mock.calls[1][0].barrier).toBe('4');
    });

    it('supports different per-leg stakes in one batch (recovery leg + base leg)', async () => {
        const send = jest
            .fn()
            .mockResolvedValueOnce({ proposal: { id: 'p1', ask_price: 0.7 } })
            .mockResolvedValueOnce({ proposal: { id: 'p2', ask_price: 0.35 } })
            .mockResolvedValueOnce({
                buy: { contract_id: 111, buy_price: 0.7, payout: 1.68, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.84, buy_time: 1000, transaction_ids: { buy: 2 } },
            });
        installApi(send);
        const results = await purchaseDigitContractsBatch(
            [
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: 0.7,
                    contractType: 'DIGITOVER',
                    barrier: 5,
                    duration: 1,
                    durationUnit: 't',
                },
                {
                    symbol: 'R_100',
                    currency: 'USD',
                    stake: 0.35,
                    contractType: 'DIGITUNDER',
                    barrier: 4,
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
                    contractType: 'DIGITOVER',
                    barrier: 5,
                    duration: 1,
                    durationUnit: 't',
                },
                {
                    symbol: 'R_50',
                    currency: 'USD',
                    stake: 0.35,
                    contractType: 'DIGITUNDER',
                    barrier: 4,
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
                buy: { contract_id: 111, buy_price: 0.35, payout: 0.84, buy_time: 1000, transaction_ids: { buy: 1 } },
            })
            .mockResolvedValueOnce({
                buy: { contract_id: 222, buy_price: 0.35, payout: 0.84, buy_time: 1002, transaction_ids: { buy: 2 } },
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

describe('Trading Lab Over + Under hedge — auditable logging', () => {
    it('logs a profitable hedge with the winning leg offsetting the loser as PROFITABLE with Recovery NONE', () => {
        const decision = processOverUnderHedgeResult(-0.35, 0.63, martingaleConfig, freshLegs(), 0);
        const line = formatOverUnderHedgeLog(-0.35, 0.63, decision);
        expect(line).toContain('Over: LOSS (-0.35)');
        expect(line).toContain('Under: WIN (+0.63)');
        expect(line).toContain('Combined P&L: +0.28');
        expect(line).toContain('Result: PROFITABLE HEDGE');
        expect(line).toContain('Recovery: NONE');
    });

    it('logs a negative one-sided hedge with the losing leg only', () => {
        const decision = processOverUnderHedgeResult(-0.7, 0.35, martingaleConfig, freshLegs(), 0);
        const line = formatOverUnderHedgeLog(-0.7, 0.35, decision);
        expect(line).toContain('Result: NEGATIVE HEDGE');
        expect(line).toContain('Recovery: OVER ONLY');
    });

    it('logs the mirrored negative one-sided hedge with Under-only recovery', () => {
        const decision = processOverUnderHedgeResult(0.35, -0.7, martingaleConfig, freshLegs(), 0);
        expect(formatOverUnderHedgeLog(0.35, -0.7, decision)).toContain('Recovery: UNDER ONLY');
    });

    it('logs two losses with both legs recovering', () => {
        const decision = processOverUnderHedgeResult(-0.35, -0.35, martingaleConfig, freshLegs(), 0);
        expect(formatOverUnderHedgeLog(-0.35, -0.35, decision)).toContain('Recovery: OVER + UNDER');
    });

    it('logs a break-even hedge without counting it as profitable', () => {
        const decision = processOverUnderHedgeResult(-0.7, 0.7, martingaleConfig, freshLegs(), 0);
        expect(formatOverUnderHedgeLog(-0.7, 0.7, decision)).toContain('Result: BREAK-EVEN HEDGE');
        expect(formatOverUnderHedgeLog(-0.7, 0.7, decision)).toContain('Recovery: NONE');
    });
});

describe('Trading Lab Over + Under hedge — combined-first risk-stop settlement (regression)', () => {
    // Same combined-first settlement as the Rise + Fall hedge: BOTH
    // legs' settled P&L lands in the session first and Take Profit /
    // Stop Loss / trade limit are evaluated ONCE on the COMBINED total,
    // so a winning Over leg (the first leg) can never declare a "win"
    // on a hedge whose total settled P&L is still negative.
    const tpConfig = { ...martingaleConfig, takeProfit: 1.0, stopLoss: 0, tradeLimit: 0 };

    const applyBothLegsCombinedFirst = (
        overProfit: number,
        underProfit: number,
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
        [overProfit, underProfit].forEach(profit => {
            aggregate = processTradeResult(profit, riskConfig, aggregate).session;
        });
        return aggregate;
    };

    it('a winning Over leg that alone would cross TP never declares a win while the Under leg drags the total negative', () => {
        const combined = applyBothLegsCombinedFirst(0.95, -1.0, { ...DEFAULT_SESSION, sessionPnl: 0.5 });
        expect(combined.sessionPnl).toBe(0.45);
        expect(combined.wins).toBe(1);
        expect(combined.losses).toBe(1);
        const stops = evaluateSessionRiskStops(tpConfig, combined);
        expect(stops.shouldStop).toBe(false);
        expect(stops.stopReason).toBeNull();
    });

    it('mirrored: Under-wins-first settles to the identical combined session and decision', () => {
        const underFirst = applyBothLegsCombinedFirst(-1.0, 0.95, { ...DEFAULT_SESSION, sessionPnl: 0.5 });
        expect(underFirst.sessionPnl).toBe(0.45);
        expect(evaluateSessionRiskStops(tpConfig, underFirst).shouldStop).toBe(false);
    });
});

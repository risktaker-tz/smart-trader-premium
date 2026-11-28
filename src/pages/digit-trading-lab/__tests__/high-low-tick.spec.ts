jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import {
    clearHotProposalSubscriptions,
    DEFAULT_CONFIG,
    DEFAULT_SESSION,
    discoverHighLowTickMarkets,
    getDerivContractType,
    getDurationLimits,
    getHotProposalKey,
    hasExecutionPrediction,
    HIGH_LOW_TICK_DERIV_TYPES,
    isHighLowTickDerivType,
    isHighLowTickSelectionValid,
    loadAllConfigs,
    processTradeResult,
    processHedgeTradeResult,
    purchaseDigitContract,
    purchaseDigitContractsBatch,
    subscribeToContractSettlement,
} from '../digit-trading-engine';

describe('Trading Lab High/Low Tick mapping', () => {
    it('maps UI High to TICKHIGH and UI Low to TICKLOW exclusively', () => {
        expect(getDerivContractType('tick_high')).toBe('TICKHIGH');
        expect(getDerivContractType('tick_low')).toBe('TICKLOW');
    });

    it('never confuses High/Low Tick with Rise/Fall or Higher/Lower', () => {
        // Rise/Fall stays CALL/PUT — untouched by the new contract.
        expect(getDerivContractType('rise')).toBe('CALL');
        expect(getDerivContractType('fall')).toBe('PUT');
        // The High/Low Tick Deriv types are exactly TICKHIGH / TICKLOW.
        expect([...HIGH_LOW_TICK_DERIV_TYPES].sort()).toEqual(['TICKHIGH', 'TICKLOW']);
        expect(isHighLowTickDerivType('TICKHIGH')).toBe(true);
        expect(isHighLowTickDerivType('TICKLOW')).toBe(true);
        expect(isHighLowTickDerivType('CALL')).toBe(false);
        expect(isHighLowTickDerivType('PUT')).toBe(false);
        expect(isHighLowTickDerivType('HIGHER')).toBe(false);
        expect(isHighLowTickDerivType('LOWER')).toBe(false);
        expect(isHighLowTickDerivType('DIGITOVER')).toBe(false);
    });

    it('recognizes a High/Low Tick prediction as an executable prediction', () => {
        expect(hasExecutionPrediction('high_low_tick', { prediction: 'tick_high' } as never)).toBe(true);
        expect(hasExecutionPrediction('high_low_tick', { prediction: 'tick_low' } as never)).toBe(true);
        expect(hasExecutionPrediction('high_low_tick', { prediction: null } as never)).toBe(false);
    });

    it('operates in tick duration with the shared duration limits', () => {
        expect(getDurationLimits('high_low_tick', 't')).toEqual({ min: 1, max: 10 });
    });
});

describe('Trading Lab High/Low Tick selected tick validation', () => {
    it('accepts positive integer positions inside the duration window', () => {
        expect(isHighLowTickSelectionValid(1, 1)).toBe(true);
        expect(isHighLowTickSelectionValid(5, 10)).toBe(true);
        expect(isHighLowTickSelectionValid(10, 10)).toBe(true);
    });

    it('rejects zero, negative, fractional and out-of-window positions', () => {
        expect(isHighLowTickSelectionValid(0, 10)).toBe(false);
        expect(isHighLowTickSelectionValid(-3, 10)).toBe(false);
        expect(isHighLowTickSelectionValid(2.5, 10)).toBe(false);
        expect(isHighLowTickSelectionValid(11, 10)).toBe(false);
        expect(isHighLowTickSelectionValid(5, 0)).toBe(false);
        expect(isHighLowTickSelectionValid(5, -1)).toBe(false);
        expect(isHighLowTickSelectionValid(NaN, 10)).toBe(false);
    });
});

describe('Trading Lab High/Low Tick proposal payload', () => {
    const installApi = (send: jest.Mock) => {
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };
    };

    it('includes selected_tick, tick duration unit and underlying_symbol only for TICKHIGH', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'hlt-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'hlt-contract-1', buy_price: '0.35' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'TICKHIGH',
            duration: 10,
            durationUnit: 't',
            selectedTick: 5,
        });

        // The Deriv options API names the market field `underlying_symbol`
        // and rejects a parallel `symbol` property ("Properties not
        // allowed: symbol"), so the request must carry exactly one market
        // field for TICKHIGH / TICKLOW.
        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 0.35,
            basis: 'stake',
            contract_type: 'TICKHIGH',
            currency: 'USD',
            duration: 10,
            duration_unit: 't',
            underlying_symbol: 'R_100',
            selected_tick: 5,
        });
        expect(send.mock.calls[0][0].symbol).toBeUndefined();
    });

    it('switches the proposal contract type when the user flips High to Low', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'hlt-2', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'hlt-contract-2', buy_price: '0.35' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'TICKLOW',
            duration: 8,
            durationUnit: 't',
            selectedTick: 3,
        });

        expect(send.mock.calls[0][0]).toMatchObject({
            contract_type: 'TICKLOW',
            duration_unit: 't',
            selected_tick: 3,
            underlying_symbol: 'R_100',
        });
        expect(send.mock.calls[0][0].symbol).toBeUndefined();
        expect(send.mock.calls[0][0].contract_type).not.toBe('TICKHIGH');
    });

    it('keeps the exact legacy request shape for non High/Low Tick contracts', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'rf-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'rf-contract-1', buy_price: '0.35' } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'CALL',
            duration: 3,
            durationUnit: 't',
        });

        // Rise/Fall and every other contract must not gain selected_tick
        // or underlying_symbol — byte-identical request shape as before.
        expect(send.mock.calls[0][0]).toEqual({
            proposal: 1,
            amount: 0.35,
            basis: 'stake',
            contract_type: 'CALL',
            currency: 'USD',
            duration: 3,
            duration_unit: 't',
            symbol: 'R_100',
        });
    });

    it('buys through the proposal id returned by Deriv', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'buy-me-123', ask_price: '0.42' } })
            .mockResolvedValueOnce({ buy: { contract_id: 98765, buy_price: '0.42', payout: '0.80' } });
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.42,
            contractType: 'TICKHIGH',
            duration: 10,
            durationUnit: 't',
            selectedTick: 5,
        });

        expect(send.mock.calls[1][0]).toEqual({ buy: 'buy-me-123', price: 0.42 });
        expect(result?.contract_id).toBe(98765);
        expect(result?.payout).toBe(0.8);
    });

    it('keys hot proposals by the selected tick so a tick switch cannot reuse the old stream', () => {
        const base = {
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'TICKHIGH',
            duration: 10,
            durationUnit: 't' as const,
            selectedTick: 5,
        };

        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, selectedTick: 6 }));
        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, contractType: 'TICKLOW' }));
        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, symbol: 'R_50' }));
        expect(getHotProposalKey(base)).not.toBe(getHotProposalKey({ ...base, duration: 8 }));
    });
});

describe('Trading Lab High/Low Tick supported market discovery', () => {
    const makeContractsForResponse = (types: string[]) => ({
        contracts_for: { available: types.map(contract_type => ({ contract_type })) },
    });

    const installSymbols = (symbols: Array<Record<string, unknown>>) => {
        (api_base as unknown as { active_symbols: Array<Record<string, unknown>> }).active_symbols = symbols;
        (api_base as unknown as { active_symbols_promise?: Promise<unknown> }).active_symbols_promise = undefined;
    };

    it('returns only markets whose contracts_for metadata lists TICKHIGH or TICKLOW', async () => {
        installSymbols([
            { symbol: 'R_10', display_name: 'Volatility 10 Index', market: 'synthetic_index', exchange_is_open: 1 },
            { symbol: 'R_100', display_name: 'Volatility 100 Index', market: 'synthetic_index', exchange_is_open: 1 },
            { symbol: '1HZ10V', display_name: 'Volatility 10 (1s) Index', market: 'synthetic_index', exchange_is_open: 1 },
        ]);
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.contracts_for === 'R_10') return Promise.resolve(makeContractsForResponse(['CALL', 'PUT']));
            if (request.contracts_for === 'R_100') return Promise.resolve(makeContractsForResponse(['CALL', 'PUT', 'TICKHIGH', 'TICKLOW']));
            if (request.contracts_for === '1HZ10V') return Promise.resolve(makeContractsForResponse(['DIGITEVEN']));
            return Promise.resolve(makeContractsForResponse([]));
        });
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };

        const supported = await discoverHighLowTickMarkets();

        expect(supported.map(market => market.symbol)).toEqual(['R_100']);
        expect(supported[0].display_name).toBe('Volatility 100 Index');
    });

    it('excludes closed markets and never copies another tool market list', async () => {
        installSymbols([
            { symbol: 'R_CLOSED', display_name: 'Closed Market', market: 'synthetic_index', exchange_is_open: 0 },
        ]);
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send: jest.fn(() => Promise.resolve(makeContractsForResponse(['TICKHIGH', 'TICKLOW', 'DIGITMATCH', 'DIGITDIFF']))),
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };

        const supported = await discoverHighLowTickMarkets();
        expect(supported).toEqual([]);
    });
});

describe('Trading Lab High/Low Tick defaults and persistence', () => {
    it('provides a default selected tick on the shared config', () => {
        expect(DEFAULT_CONFIG.highLowTickSelectedTick).toBeGreaterThanOrEqual(1);
    });

    it('loads a high_low_tick config with tick duration, a prediction and a valid selected tick', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        const config = all.high_low_tick;

        expect(config.prediction).toBe('tick_high');
        expect(config.durationUnit).toBe('t');
        expect(isHighLowTickSelectionValid(config.highLowTickSelectedTick, config.purchaseDuration)).toBe(true);
    });

    it('defaults the tick duration to 5 ticks for a fresh config (was 10)', () => {
        localStorage.clear();
        const all = loadAllConfigs();
        const config = all.high_low_tick;

        // Default tick duration is 5 (changed from 10). The selected
        // tick (5) remains valid since 5 ≤ 5.
        expect(config.purchaseDuration).toBe(5);
        // The selected tick stays at 5 — the last tick in the window.
        expect(config.highLowTickSelectedTick).toBe(5);
        expect(isHighLowTickSelectionValid(config.highLowTickSelectedTick, config.purchaseDuration)).toBe(true);
    });

    it('falls back to a 5-tick duration in the malformed-stored-value catch branch', () => {
        // Inject garbage into localStorage so loadAllConfigs() throws
        // during JSON.parse and falls back to the catch-branch defaults.
        localStorage.setItem('digit_trading_lab_config', '{ this is not JSON }');
        const all = loadAllConfigs();
        expect(all.high_low_tick.purchaseDuration).toBe(5);
        expect(all.high_low_tick.highLowTickSelectedTick).toBe(5);
    });

    it('preserves a user-overridden tick duration across reloads', () => {
        localStorage.clear();
        const stored = loadAllConfigs();
        // User explicitly sets duration to 8 (still ≤ 10 max, still ≥
        // 5 selected tick). The stored value must win over the new
        // default of 5 — otherwise the default change would silently
        // override the user's saved preference.
        stored.high_low_tick = {
            ...stored.high_low_tick,
            purchaseDuration: 8,
            highLowTickSelectedTick: 4,
        };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(stored));
        const reloaded = loadAllConfigs();
        expect(reloaded.high_low_tick.purchaseDuration).toBe(8);
        expect(reloaded.high_low_tick.highLowTickSelectedTick).toBe(4);
    });

    it('restores a stored selected tick and forces the tick duration unit', () => {
        localStorage.clear();
        const stored = loadAllConfigs();
        stored.high_low_tick = {
            ...stored.high_low_tick,
            prediction: 'tick_low',
            purchaseDuration: 8,
            durationUnit: 'm' as never,
            highLowTickSelectedTick: 7,
        };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(stored));

        const reloaded = loadAllConfigs().high_low_tick;
        expect(reloaded.prediction).toBe('tick_low');
        expect(reloaded.highLowTickSelectedTick).toBe(7);
        expect(reloaded.durationUnit).toBe('t');
    });

    it('sanitizes an invalid stored selected tick back to a positive integer', () => {
        localStorage.clear();
        const stored = loadAllConfigs();
        stored.high_low_tick = {
            ...stored.high_low_tick,
            highLowTickSelectedTick: -4.7,
        };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(stored));

        const reloaded = loadAllConfigs().high_low_tick;
        expect(Number.isInteger(reloaded.highLowTickSelectedTick)).toBe(true);
        expect(reloaded.highLowTickSelectedTick).toBeGreaterThanOrEqual(1);
    });
});

describe('Trading Lab High/Low Tick risk integration', () => {
    it('flows through the shared take-profit stop rule', () => {
        const config = { ...DEFAULT_CONFIG, takeProfit: 5, stopLoss: 0 };
        const session = {
            sessionPnl: 5.5,
            totalTrades: 10,
        } as never;

        const result = processTradeResult(0.5, config, session, 100);
        expect(result.shouldStop).toBe(true);
        expect(String(result.stopReason).toLowerCase()).toContain('take profit');
    });

    it('flows through the shared stop-loss rule', () => {
        const config = { ...DEFAULT_CONFIG, takeProfit: 0, stopLoss: 5 };
        const session = {
            sessionPnl: -5.5,
            totalTrades: 10,
        } as never;

        const result = processTradeResult(-0.5, config, session, 100);
        expect(result.shouldStop).toBe(true);
    });

    it('never marks a trade lost while the broker contract is still open', () => {
        let messageHandler: ((message: unknown) => void) | null = null;
        const send = jest.fn().mockResolvedValue({});
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({
                subscribe: jest.fn((handler: (message: unknown) => void) => {
                    messageHandler = handler;
                    return { unsubscribe: jest.fn() };
                }),
            })),
        };
        const onSettled = jest.fn();
        subscribeToContractSettlement('777', onSettled, 60_000);

        // Live (not sold) contract update — must NOT settle the trade.
        (messageHandler as ((message: unknown) => void) | null)?.({
            data: {
                proposal_open_contract: {
                    contract_id: 777,
                    is_sold: 0,
                    status: 'open',
                    profit: '-0.10',
                    selected_tick: 5,
                },
            },
        });
        expect(onSettled).not.toHaveBeenCalled();

        // Broker-settled result is authoritative for WIN/LOSS.
        (messageHandler as ((message: unknown) => void) | null)?.({
            data: {
                proposal_open_contract: {
                    contract_id: 777,
                    is_sold: 1,
                    status: 'won',
                    profit: '0.82',
                },
            },
        });
        expect(onSettled).toHaveBeenCalledWith(0.82, expect.objectContaining({ status: 'won' }));
    });
});

describe('Trading Lab High/Low Tick stop semantics', () => {
    it('aborts an in-flight purchase when the run is stopped (no new trades after Stop)', async () => {
        const send = jest.fn(() => new Promise(() => { /* never resolves */ }));
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 0.35,
            contractType: 'TICKHIGH',
            duration: 10,
            durationUnit: 't',
            selectedTick: 5,
        }, {
            shouldContinue: () => false,
        });

        expect(result?.error).toBe('Purchase cancelled before proposal');
        expect(send).not.toHaveBeenCalled();
        clearHotProposalSubscriptions();
    });
});

describe('Trading Lab High/Low Tick hedging configuration', () => {
    it('is OFF by default on the shared config', () => {
        expect(DEFAULT_CONFIG.highLowTickHedging).toBe(false);
    });

    it('loads hedging OFF for a fresh config, restores an explicit ON flag and sanitizes malformed values', () => {
        localStorage.clear();
        expect(loadAllConfigs().high_low_tick.highLowTickHedging).toBe(false);

        const stored = loadAllConfigs();
        stored.high_low_tick = { ...stored.high_low_tick, highLowTickHedging: true };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(stored));
        expect(loadAllConfigs().high_low_tick.highLowTickHedging).toBe(true);

        // Hedging is strictly opt-in: malformed stored values resolve to OFF.
        stored.high_low_tick = { ...stored.high_low_tick, highLowTickHedging: 'yes' as never };
        localStorage.setItem('digit_trading_lab_config', JSON.stringify(stored));
        expect(loadAllConfigs().high_low_tick.highLowTickHedging).toBe(false);
    });

    it('treats hedging mode as executable without a High/Low prediction (the hedge takes both sides)', () => {
        expect(hasExecutionPrediction('high_low_tick', { prediction: null, highLowTickHedging: true } as never)).toBe(true);
        // Hedging OFF (the default) still requires an explicit side.
        expect(hasExecutionPrediction('high_low_tick', { prediction: null, highLowTickHedging: false } as never)).toBe(false);
        expect(hasExecutionPrediction('high_low_tick', { prediction: null } as never)).toBe(false);
        // A selected side remains executable whether hedging is on or off.
        expect(hasExecutionPrediction('high_low_tick', { prediction: 'tick_high', highLowTickHedging: true } as never)).toBe(true);
    });
});

describe('Trading Lab High/Low Tick hedge money management', () => {
    const hedgeConfig = {
        ...DEFAULT_CONFIG,
        mmType: 'martingale' as const,
        mmParam: 2,
        activationTrigger: 'loss' as const,
        activationCount: 1,
        takeProfit: 0,
        stopLoss: 0,
        tradeLimit: 0,
    };

    it('engages the configured martingale only when the settled hedge PnL is negative (both legs lost)', () => {
        // Both legs lost: -0.35 (High leg) + -0.35 (Low leg) = -0.70 total.
        const settled = processHedgeTradeResult(-0.7, hedgeConfig, DEFAULT_SESSION, 100);
        expect(settled.session.losses).toBe(1);
        expect(settled.session.consecutiveLosses).toBe(1);
        expect(settled.session.sessionPnl).toBe(-0.7);
        // The martingale stake applies to BOTH legs of the next hedge.
        expect(settled.nextStake).toBe(0.7);
    });

    it('resets the martingale back to the base stake when the settled hedge PnL is positive', () => {
        const afterLoss = processHedgeTradeResult(-0.7, hedgeConfig, DEFAULT_SESSION, 100).session;
        expect(afterLoss.consecutiveLosses).toBe(1);

        // One leg won with a payout above 2x: +1.85 - 0.70 total stakes = +1.15.
        const recovered = processHedgeTradeResult(1.15, hedgeConfig, afterLoss, 100);
        expect(recovered.session.consecutiveLosses).toBe(0);
        expect(recovered.session.wins).toBe(1);
        expect(recovered.nextStake).toBe(0.35);
    });

    it('never steps the martingale up on a break-even hedge and breaks the loss streak', () => {
        const afterLoss = processHedgeTradeResult(-0.7, hedgeConfig, DEFAULT_SESSION, 100).session;
        expect(afterLoss.consecutiveLosses).toBe(1);

        // Break-even hedge: one leg's win exactly cancelled the other leg's
        // loss (payout exactly 2x). NOT negative → the MM must NOT engage.
        const breakEven = processHedgeTradeResult(0, hedgeConfig, afterLoss, 100);
        expect(breakEven.session.consecutiveLosses).toBe(0);   // loss streak broken
        expect(breakEven.session.losses).toBe(1);              // counters stay honest
        expect(breakEven.session.wins).toBe(0);
        expect(breakEven.session.totalTrades).toBe(2);          // one hedge = one trade
        expect(breakEven.session.sessionPnl).toBe(-0.7);        // PnL unchanged
        expect(breakEven.nextStake).toBe(0.35);                 // no MM step-up
    });

    it('counts one settled hedge as a single trade for the trade limit', () => {
        const limited = { ...hedgeConfig, tradeLimit: 2 };
        const first = processHedgeTradeResult(-0.7, limited, DEFAULT_SESSION, 100);
        expect(first.session.totalTrades).toBe(1);
        expect(first.shouldStop).toBe(false);

        const second = processHedgeTradeResult(-0.7, limited, first.session, 100);
        expect(second.session.totalTrades).toBe(2);
        expect(second.shouldStop).toBe(true);
        expect(String(second.stopReason).toLowerCase()).toContain('trade limit');
    });

    it('flows through the shared stop-loss rule on a negative settled hedge', () => {
        const config = { ...hedgeConfig, stopLoss: 1 };
        const result = processHedgeTradeResult(-0.7, config, { ...DEFAULT_SESSION, sessionPnl: -0.5 }, 100);
        expect(result.shouldStop).toBe(true);
        expect(String(result.stopReason).toLowerCase()).toContain('stop loss');
    });
});

describe('Trading Lab High/Low Tick hedge batch purchase', () => {
    const installApi = (send: jest.Mock) => {
        (api_base as unknown as { api: { send: jest.Mock; onMessage: jest.Mock } }).api = {
            send,
            onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
        };
    };

    const hedgeLegs = [
        { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'TICKHIGH', duration: 10, durationUnit: 't' as const, selectedTick: 5 },
        { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'TICKLOW', duration: 10, durationUnit: 't' as const, selectedTick: 5 },
    ];

    it('sends both legs with underlying_symbol + selected_tick, never symbol, at identical stakes', async () => {
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.proposal) {
                return Promise.resolve({ proposal: { id: `proposal-${request.contract_type}`, ask_price: '0.35' } });
            }
            return Promise.resolve({ buy: { contract_id: `contract-${request.buy}`, buy_price: '0.35', buy_time: 1700000000 } });
        });
        installApi(send);

        const results = await purchaseDigitContractsBatch(hedgeLegs);

        const [highProposal, lowProposal] = send.mock.calls.slice(0, 2).map(([request]) => request as Record<string, unknown>);
        expect(highProposal).toEqual({
            proposal: 1,
            amount: 0.35,
            basis: 'stake',
            contract_type: 'TICKHIGH',
            currency: 'USD',
            duration: 10,
            duration_unit: 't',
            underlying_symbol: 'R_100',
            selected_tick: 5,
        });
        expect(lowProposal).toMatchObject({
            contract_type: 'TICKLOW',
            amount: 0.35,               // each leg stakes the same configured value
            duration: 10,
            duration_unit: 't',
            underlying_symbol: 'R_100',
            selected_tick: 5,
        });
        expect(highProposal.symbol).toBeUndefined();
        expect(lowProposal.symbol).toBeUndefined();
        expect(results.every(result => !result.error)).toBe(true);
        expect(results.map(result => result.buy_time)).toEqual([1700000000, 1700000000]);
    });

    it('submits both proposals together and both buys together — no micro delays between legs', async () => {
        const events: string[] = [];
        const delayed = <T,>(value: T, label: string, ms: number) => new Promise<T>(resolve => {
            setTimeout(() => {
                events.push(`resolved:${label}`);
                resolve(value);
            }, ms);
        });
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.proposal) {
                const label = `proposal:${request.contract_type}`;
                events.push(`call:${label}`);
                return delayed({ proposal: { id: `prop-${String(request.contract_type).toLowerCase()}`, ask_price: '0.35' } }, label, 30);
            }
            events.push(`call:buy:${request.buy}`);
            return delayed({ buy: { contract_id: `contract-${request.buy}`, buy_price: '0.35', buy_time: 1700000000 } }, `buy:${request.buy}`, 30);
        });
        installApi(send);

        await purchaseDigitContractsBatch(hedgeLegs);

        // The Low leg's proposal was SUBMITTED before the High leg's proposal
        // resolved → both proposals fire together, never sequentially.
        expect(events.indexOf('call:proposal:TICKLOW')).toBeLessThan(events.indexOf('resolved:proposal:TICKHIGH'));
        // The Low leg's buy was SUBMITTED before the High leg's buy resolved →
        // both buy requests go out together with no micro delays.
        expect(events.indexOf('call:buy:prop-ticklow')).toBeLessThan(events.indexOf('resolved:buy:prop-tickhigh'));
        // No buy is submitted until BOTH proposals are validated.
        expect(events.indexOf('call:buy:prop-tickhigh')).toBeGreaterThan(events.indexOf('resolved:proposal:TICKLOW'));
    });

    it('rejects hedge legs with mismatched selected ticks before any request', async () => {
        const send = jest.fn();
        installApi(send);

        const results = await purchaseDigitContractsBatch([
            { ...hedgeLegs[0], selectedTick: 5 },
            { ...hedgeLegs[1], selectedTick: 6 },
        ]);

        expect(send).not.toHaveBeenCalled();
        expect(results.every(result => result.error?.includes('selected tick'))).toBe(true);
    });

    it('keeps the exact legacy symbol request shape for digit-contract hedge legs (regression)', async () => {
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.proposal) {
                return Promise.resolve({ proposal: { id: `proposal-${request.contract_type}`, ask_price: '0.35' } });
            }
            return Promise.resolve({ buy: { contract_id: `contract-${request.buy}`, buy_price: '0.35' } });
        });
        installApi(send);

        await purchaseDigitContractsBatch([
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITUNDER', barrier: 4, duration: 1 },
            { symbol: 'R_100', currency: 'USD', stake: 0.35, contractType: 'DIGITOVER', barrier: 5, duration: 1 },
        ]);

        const [underProposal] = send.mock.calls[0];
        expect(underProposal).toEqual({
            proposal: 1,
            amount: 0.35,
            basis: 'stake',
            contract_type: 'DIGITUNDER',
            currency: 'USD',
            duration: 1,
            duration_unit: 't',
            symbol: 'R_100',
            barrier: '4',
        });
        expect(underProposal.underlying_symbol).toBeUndefined();
        expect(underProposal.selected_tick).toBeUndefined();
    });
});

jest.mock(
    '@/services/copy-trading-service',
    () => ({
        clearAllCopyTradingData: jest.fn(),
    }),
    { virtual: true }
);

import Ticks, {
    evaluateSynchronizedSniperWindow,
    getSynchronizedSniperCountdownStatus,
    normalizeSynchronizedSniperConfig,
} from '../Ticks';

describe('default bot synchronized entry gate', () => {
    const createEngine = () => {
        const Engine = Ticks(class {});
        return new Engine();
    };

    it('does nothing when synchronized entry is disabled', () => {
        const engine = createEngine();
        engine.isCandleOpenEntry = jest.fn();

        expect(engine.isSynchronizedEntry({ enabled: false }, 'PUT')).toBe(true);
        expect(engine.isSynchronizedEntry({ enabled: false }, 'PUT', {}, false)).toBe(false);
        expect(engine.isCandleOpenEntry).not.toHaveBeenCalled();
    });

    it('passes the selected contract and default candle timeframe to the proven candle gate', () => {
        const engine = createEngine();
        engine.isCandleOpenEntry = jest.fn(() => true);

        expect(
            engine.isSynchronizedEntry(
                {
                    enabled: true,
                    mode: 'DEFAULT',
                    customInterval: 60,
                    blockId: 'trade-options',
                },
                'DIGITODD'
            )
        ).toBe(true);
        expect(engine.isCandleOpenEntry).toHaveBeenCalledWith({
            mode: 'DEFAULT',
            customInterval: 60,
            blockId: 'trade-options',
            direction: 'DIGITODD',
        });
    });

    it('preserves custom seconds and the configured Fall direction', () => {
        const engine = createEngine();
        engine.isCandleOpenEntry = jest.fn(() => false);

        expect(
            engine.isSynchronizedEntry(
                {
                    enabled: true,
                    mode: 'CUSTOM',
                    customInterval: 75,
                },
                'PUT'
            )
        ).toBe(false);
        expect(engine.isCandleOpenEntry).toHaveBeenCalledWith({
            mode: 'CUSTOM',
            customInterval: 75,
            blockId: 'default-synchronized-entry',
            direction: 'PUT',
        });
    });

    it('bypasses synchronized timing only while recover-first is actively recovering', () => {
        const engine = createEngine();
        engine.symbol = 'R_50';
        engine.isPredictionHedgeRecoveryActive = jest.fn(() => true);
        engine.isCandleOpenEntry = jest.fn(() => false);

        expect(engine.isSynchronizedEntry({ enabled: true, mode: '60' }, 'CALL', {}, true)).toBe(true);
        expect(engine.isCandleOpenEntry).not.toHaveBeenCalled();
    });

    it('keeps the proven candle-open gate untouched when the sniper window is off', () => {
        const engine = createEngine();
        engine.isCandleOpenEntry = jest.fn(() => true);

        expect(
            engine.isSynchronizedEntry(
                {
                    enabled: true,
                    mode: '60',
                    sniperWindow: { enabled: false, timing: 'end_seconds', value: 5 },
                },
                'CALL'
            )
        ).toBe(true);
        expect(engine.isCandleOpenEntry).toHaveBeenCalledTimes(1);
        expect(
            engine.isSynchronizedEntry(
                {
                    enabled: true,
                    mode: '60',
                    sniperWindow: { enabled: false, timing: 'end_seconds', value: 5 },
                },
                'CALL',
                {},
                false
            )
        ).toBe(false);
        expect(engine.isCandleOpenEntry).toHaveBeenCalledTimes(1);
    });

    it('holds a signal outside the window and releases it in the final server-timed seconds', () => {
        const engine = createEngine();
        const ticks = [{ epoch: 150, quote: 100.1 }];
        engine.symbol = 'R_10';
        engine.options = { candleInterval: 60 };
        engine.$scope = { ticksService: { ticks: new Map([['R_10', ticks]]) } };
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        const config = {
            enabled: true,
            mode: '60',
            blockId: 'sniper-test',
            sniperWindow: { enabled: true, timing: 'end_seconds', value: 5 },
        };

        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, true)).toBe(false);
        ticks.push({ epoch: 174, quote: 100.2 });
        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, false)).toBe(false);
        ticks.push({ epoch: 175, quote: 100.3 });
        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, false)).toBe(true);
    });

    it('counts five seconds from candle open before releasing a held beginning signal', () => {
        const engine = createEngine();
        const ticks = [{ epoch: 120, quote: 100.1 }];
        engine.symbol = 'R_10';
        engine.options = { candleInterval: 60 };
        engine.$scope = { ticksService: { ticks: new Map([['R_10', ticks]]) } };
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        const config = {
            enabled: true,
            mode: '60',
            blockId: 'sniper-beginning-test',
            sniperWindow: { enabled: true, timing: 'beginning_seconds', value: 5 },
        };

        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, true)).toBe(false);
        ticks.push({ epoch: 124, quote: 100.2 });
        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, false)).toBe(false);
        ticks.push({ epoch: 125, quote: 100.3 });
        expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade: false }, false)).toBe(true);
    });

    it.each([true, false])(
        'bypasses a configured sniper window during active recover-first when check-each-trade is %s',
        checkEachTrade => {
            const engine = createEngine();
            engine.symbol = 'R_10';
            engine.isPredictionHedgeRecoveryActive = jest.fn(() => true);
            engine.isSynchronizedSniperEntry = jest.fn(() => false);
            const config = {
                enabled: true,
                mode: '300',
                blockId: 'sniper-recovery-offset-test',
                sniperWindow: { enabled: true, timing: 'beginning_minutes', value: 1 },
            };

            expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade }, true)).toBe(true);
            expect(engine.isSynchronizedSniperEntry).not.toHaveBeenCalled();
        }
    );

    it.each([true, false])(
        'keeps normal synchronized entries behind the sniper window when check-each-trade is %s',
        checkEachTrade => {
            const engine = createEngine();
            engine.symbol = 'R_10';
            engine.isPredictionHedgeRecoveryActive = jest.fn(() => false);
            engine.isSynchronizedSniperEntry = jest.fn(() => false);
            const config = {
                enabled: true,
                mode: '300',
                sniperWindow: { enabled: true, timing: 'beginning_minutes', value: 1 },
            };

            expect(engine.isSynchronizedEntry(config, 'CALL', { checkEachTrade }, true)).toBe(false);
            expect(engine.isSynchronizedSniperEntry).toHaveBeenCalledWith(config, { checkEachTrade }, true);
        }
    );

    it('rechecks an armed entry condition after the sniper window opens', () => {
        const engine = createEngine();
        const ticks = [{ epoch: 150, quote: 100.1 }];
        engine.symbol = 'R_25';
        engine.options = { candleInterval: 60 };
        engine.$scope = { ticksService: { ticks: new Map([['R_25', ticks]]) } };
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        engine.isUniversalEntryTrigger = jest.fn(() => true);
        const config = {
            enabled: true,
            mode: '60',
            sniperWindow: { enabled: true, timing: 'end_seconds', value: 5 },
        };
        const entryConfig = { mode: 'digit', checkEachTrade: true };

        expect(engine.isSynchronizedEntry(config, 'CALL', entryConfig, true)).toBe(false);
        ticks.push({ epoch: 177, quote: 100.2 });
        expect(engine.isSynchronizedEntry(config, 'CALL', entryConfig, false)).toBe(true);
        expect(engine.isUniversalEntryTrigger).toHaveBeenCalledWith(entryConfig, {
            remember: false,
            symbol: 'R_25',
        });
    });

    it('isolates identical candle windows by market symbol', () => {
        const engine = createEngine();
        const ticksBySymbol = new Map([
            ['R_10', [{ epoch: 125, quote: 100.1 }]],
            ['R_50', [{ epoch: 125, quote: 200.1 }]],
        ]);
        engine.options = { candleInterval: 60 };
        engine.$scope = { ticksService: { ticks: ticksBySymbol } };
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        const config = {
            enabled: true,
            mode: '60',
            sniperWindow: { enabled: true, timing: 'beginning_seconds', value: 5 },
        };

        engine.symbol = 'R_10';
        expect(engine.isSynchronizedEntry(config, 'CALL', {}, true)).toBe(true);
        engine.symbol = 'R_50';
        expect(engine.isSynchronizedEntry(config, 'CALL', {}, true)).toBe(true);
    });

    it('holds auto-market signals per symbol without blocking another market window', () => {
        const engine = createEngine();
        engine.options = { candleInterval: 60 };
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        const config = {
            enabled: true,
            mode: '60',
            sniperWindow: { enabled: true, timing: 'end_seconds', value: 5 },
        };
        const marketA = {
            currentConditionEvaluated: true,
            epoch: 150,
            monitorState: { digits: ['1'], runtime: {}, lastTickKey: '150:100.1' },
            symbol: 'R_10',
            tickEpochs: [119, 150],
            tickKey: '150:100.1',
        };
        const marketB = {
            currentConditionEvaluated: true,
            epoch: 177,
            monitorState: { digits: ['2'], runtime: {}, lastTickKey: '177:200.2' },
            symbol: 'R_50',
            tickEpochs: [119, 177],
            tickKey: '177:200.2',
        };

        expect(engine.isSynchronizedSniperEntry(config, {}, true, marketA, true)).toBe(false);
        expect(engine.isSynchronizedSniperEntry(config, {}, true, marketB, true)).toBe(true);
        expect(
            Array.from(engine.synchronizedSniperStates.values()).find(state => state.symbol === 'R_10')
        ).toMatchObject({ signalHeld: true });
    });

    it('starts no sniper runtime on initial disabled configuration and rotates only after a real change', () => {
        const engine = createEngine();
        engine.beginRuntimeSession = jest.fn();
        engine.clearSynchronizedSniperRuntime = jest.fn();

        engine.configureSynchronizedEntry({ enabled: true, mode: '60', sniperWindow: { enabled: false } });
        expect(engine.beginRuntimeSession).not.toHaveBeenCalled();
        expect(engine.runtimePlan.synchronizedSniperEntry).toBe(false);

        engine.configureSynchronizedEntry({
            enabled: true,
            mode: '60',
            sniperWindow: { enabled: true, timing: 'end_seconds', value: 5 },
        });
        expect(engine.beginRuntimeSession).toHaveBeenCalledWith('synchronized-entry-configuration');
        expect(engine.runtimePlan.synchronizedSniperEntry).toBe(true);
    });
});

describe('normal trade entry triggers', () => {
    const createEngine = () => {
        const Engine = Ticks(class {});
        return new Engine();
    };

    it('matches only the configured manual digit', () => {
        const engine = createEngine();

        expect(engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 7 }, { digits: ['4', '7'] })).toBe(
            true
        );
        expect(engine.isUniversalEntryTrigger({ mode: 'last_digit_equals', digit: 3 }, { digits: ['4', '7'] })).toBe(
            false
        );
    });

    it('ranks exactly the latest 1000 digits and ignores older history', () => {
        const engine = createEngine();
        const latestThousand = Array.from({ length: 1000 }, (_, index) => String((index + 1) % 10));
        const digits = ['9', ...latestThousand];

        expect(
            engine.isUniversalEntryTrigger(
                { mode: 'distribution_rank', lookback: 1000, order: 'most', rank: 1 },
                { digits }
            )
        ).toBe(true);
    });

    it('uses quote movement for rise and fall streak triggers', () => {
        const engine = createEngine();
        engine.symbol = 'R_10';
        engine.$scope = {
            ticksService: {
                ticks: new Map([['R_10', [{ quote: 100 }, { quote: 101 }, { quote: 102 }, { quote: 103 }]]]),
            },
        };

        expect(
            engine.isUniversalEntryTrigger({ mode: 'rise_fall_streak', riseFallDirection: 'rise', riseFallCount: 3 })
        ).toBe(true);
        expect(
            engine.isUniversalEntryTrigger({ mode: 'rise_fall_streak', riseFallDirection: 'fall', riseFallCount: 3 })
        ).toBe(false);
    });
});

describe('synchronized sniper window calculations', () => {
    it('reports both the pending execution window and parent candle countdown', () => {
        const windowState = evaluateSynchronizedSniperWindow({
            epoch: 150,
            granularity: 60,
            sniper: { enabled: true, timing: 'end_seconds', value: 5 },
        });

        expect(
            getSynchronizedSniperCountdownStatus({
                granularity: 60,
                signalHeld: true,
                sniper: { enabled: true, timing: 'end_seconds', value: 5 },
                windowState,
            })
        ).toMatchObject({
            message: 'Sniper execution in 25s. Qualified signal held. Current 1m candle closes in 30s.',
        });
    });

    it('reports tick progress without converting ticks into seconds', () => {
        const windowState = evaluateSynchronizedSniperWindow({
            epoch: 122,
            granularity: 60,
            sniper: { enabled: true, timing: 'beginning_ticks', value: 5 },
            tickOrdinal: 2,
        });

        expect(
            getSynchronizedSniperCountdownStatus({
                granularity: 60,
                sniper: { enabled: true, timing: 'beginning_ticks', value: 5 },
                tickOrdinal: 2,
                windowState,
            })
        ).toMatchObject({
            message: 'Waiting 3 ticks for sniper execution. Waiting for a qualified entry condition. Current 1m candle closes in 58s.',
        });
    });

    it('requires a positive whole number for X', () => {
        expect(
            normalizeSynchronizedSniperConfig({
                enabled: true,
                sniperWindow: { enabled: true, timing: 'end_seconds', value: 1.5 },
            })
        ).toMatchObject({ enabled: true, value: null });
    });

    it('rejects time windows larger than their parent timeframe', () => {
        expect(
            evaluateSynchronizedSniperWindow({
                epoch: 150,
                granularity: 60,
                sniper: { enabled: true, timing: 'beginning_minutes', value: 2 },
            })
        ).toMatchObject({ valid: false });
    });

    it('opens on the configured beginning tick', () => {
        expect(
            evaluateSynchronizedSniperWindow({
                epoch: 122,
                granularity: 60,
                sniper: { enabled: true, timing: 'beginning_ticks', value: 2 },
                tickOrdinal: 1,
            })
        ).toMatchObject({ open: false, phase: 'waiting_for_sniper_window', ticksToWindow: 1, valid: true });
        expect(
            evaluateSynchronizedSniperWindow({
                epoch: 122,
                granularity: 60,
                sniper: { enabled: true, timing: 'beginning_ticks', value: 2 },
                tickOrdinal: 2,
            })
        ).toMatchObject({ open: true, phase: 'active', ticksToWindow: 0, valid: true });
        expect(
            evaluateSynchronizedSniperWindow({
                epoch: 123,
                granularity: 60,
                sniper: { enabled: true, timing: 'beginning_ticks', value: 2 },
                tickOrdinal: 3,
            })
        ).toMatchObject({ open: false, phase: 'expired', valid: true });
    });

    it('waits for synchronized candle tick data before opening a beginning-ticks window', () => {
        const sniper = { enabled: true, timing: 'beginning_ticks', value: 2 };
        const windowState = evaluateSynchronizedSniperWindow({ epoch: 122, granularity: 60, sniper });

        expect(windowState).toMatchObject({
            open: false,
            phase: 'waiting_for_synchronized_candle',
        });
        expect(getSynchronizedSniperCountdownStatus({ granularity: 60, sniper, windowState })).toMatchObject({
            message:
                'Waiting for synchronized candle tick data. Waiting for a qualified entry condition. Current 1m candle closes in 58s.',
        });
    });

    it.each([
        {
            name: '1m candle with first 5 seconds',
            waitingEpoch: 124,
            activeEpoch: 125,
            expiredEpoch: 130,
            granularity: 60,
            sniper: { enabled: true, timing: 'beginning_seconds', value: 5 },
        },
        {
            name: '2m candle with first 1 minute',
            waitingEpoch: 179,
            activeEpoch: 180,
            expiredEpoch: 186,
            granularity: 120,
            sniper: { enabled: true, timing: 'beginning_minutes', value: 1 },
        },
        {
            name: '5m candle with first 1 minute',
            waitingEpoch: 359,
            activeEpoch: 360,
            expiredEpoch: 366,
            granularity: 300,
            sniper: { enabled: true, timing: 'beginning_minutes', value: 1 },
        },
        {
            name: '3m candle with first 1 minute',
            waitingEpoch: 239,
            activeEpoch: 240,
            expiredEpoch: 246,
            granularity: 180,
            sniper: { enabled: true, timing: 'beginning_minutes', value: 1 },
        },
    ])('counts to $name inside the synchronized candle', ({ activeEpoch, expiredEpoch, granularity, sniper, waitingEpoch }) => {
        expect(evaluateSynchronizedSniperWindow({ epoch: waitingEpoch, granularity, sniper })).toMatchObject({
            open: false,
            phase: 'waiting_for_sniper_window',
            secondsToWindow: 1,
        });
        expect(evaluateSynchronizedSniperWindow({ epoch: activeEpoch, granularity, sniper })).toMatchObject({
            open: true,
            phase: 'active',
        });
        expect(evaluateSynchronizedSniperWindow({ epoch: expiredEpoch, granularity, sniper })).toMatchObject({
            open: false,
            phase: 'expired',
        });
    });

    it.each([
        {
            name: '1m candle with last 5 seconds',
            activeEpoch: 175,
            waitingEpoch: 174,
            granularity: 60,
            sniper: { enabled: true, timing: 'end_seconds', value: 5 },
        },
        {
            name: '5m candle with last 1 minute',
            activeEpoch: 240,
            waitingEpoch: 239,
            granularity: 300,
            sniper: { enabled: true, timing: 'end_minutes', value: 1 },
        },
        {
            name: '3m candle with last 1 minute',
            activeEpoch: 120,
            waitingEpoch: 119,
            granularity: 180,
            sniper: { enabled: true, timing: 'end_minutes', value: 1 },
        },
    ])('keeps $name inside the synchronized candle', ({ activeEpoch, waitingEpoch, granularity, sniper }) => {
        expect(evaluateSynchronizedSniperWindow({ epoch: waitingEpoch, granularity, sniper })).toMatchObject({
            open: false,
            phase: 'waiting_for_sniper_window',
        });
        expect(evaluateSynchronizedSniperWindow({ epoch: activeEpoch, granularity, sniper })).toMatchObject({
            open: true,
            phase: 'active',
        });
    });

    it('keeps the existing timeframe-start entry window unchanged', () => {
        const sniper = { enabled: true, timing: 'beginning', value: 5 };

        expect(evaluateSynchronizedSniperWindow({ epoch: 124, granularity: 60, sniper })).toMatchObject({
            open: true,
            phase: 'active',
        });
        expect(evaluateSynchronizedSniperWindow({ epoch: 125, granularity: 60, sniper })).toMatchObject({
            open: false,
            phase: 'expired',
        });
    });

    it('preserves the final tick-confirmed seconds window inside its synchronized candle', () => {
        const sniper = { enabled: true, timing: 'end_final_tick_window', value: 5 };

        expect(evaluateSynchronizedSniperWindow({ epoch: 174, granularity: 60, sniper })).toMatchObject({
            open: false,
            phase: 'waiting_for_sniper_window',
        });
        expect(evaluateSynchronizedSniperWindow({ epoch: 175, granularity: 60, sniper })).toMatchObject({
            open: true,
            phase: 'active',
        });
    });

    it('labels an elapsed first window as expired instead of a pending same-candle window', () => {
        const sniper = { enabled: true, timing: 'beginning_seconds', value: 5 };
        const windowState = evaluateSynchronizedSniperWindow({ epoch: 135, granularity: 60, sniper });

        expect(getSynchronizedSniperCountdownStatus({ granularity: 60, sniper, windowState })).toMatchObject({
            message:
                'Sniper window expired. Next synchronized candle opens in 45s. Waiting for a qualified entry condition. Current 1m candle closes in 45s.',
        });
    });
});

describe('default bot prediction hedge entry gate', () => {
    const createEngine = digits => {
        const Engine = Ticks(class {});
        const engine = new Engine();
        engine.getCachedLastDigitList = jest.fn(() => digits.map(String));
        engine.predictionHedgeConfig = { enabled: true };
        return engine;
    };

    it('applies within-group as a pre-execution filter over the configured last digits', () => {
        const engine = createEngine([8, 0, 1, 2]);

        expect(
            engine.isUniversalEntryTrigger({
                mode: 'strategy_condition',
                condition: {
                    source: 'digits',
                    count: 3,
                    countMode: 'exact',
                    operator: 'within_group',
                    customGroup: '0,1,2,3,4',
                    confirmation: 'none',
                },
            })
        ).toBe(true);
    });

    it('stages the auto-market symbol without mutating the primary market cache', () => {
        const engine = createEngine([1, 2, 3]);
        engine.symbol = '1HZ10V';
        engine.options = { symbol: '1HZ10V' };
        engine.tradeOptions = { symbol: '1HZ10V' };
        engine.predictionHedgeAutoMarketMonitor = { active: true, purchasePending: false };
        engine.predictionHedgeAutoMarketCandidate = {
            symbol: 'R_25',
            displayName: 'Volatility 25 Index',
            tickKey: '100:123.45',
            digits: ['2', '4', '5'],
            consumed: false,
        };

        expect(engine.isUniversalEntryTrigger({ mode: 'strategy_condition', autoMarketMonitor: true })).toBe(true);
        expect(engine.predictionHedgeAutoMarketPurchaseContext).toMatchObject({
            symbol: 'R_25',
            tickKey: '100:123.45',
            digits: ['2', '4', '5'],
        });
        expect(engine.symbol).toBe('1HZ10V');
        expect(engine.options.symbol).toBe('1HZ10V');
        expect(engine.tradeOptions.symbol).toBe('1HZ10V');
    });
});

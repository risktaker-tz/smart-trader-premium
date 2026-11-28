jest.mock(
    '@/services/copy-trading-service',
    () => ({
        clearAllCopyTradingData: jest.fn(),
    }),
    { virtual: true }
);

jest.mock('../../utils/broadcast', () => ({
    contract: jest.fn(),
    contractStatus: jest.fn(),
    info: jest.fn(),
    log: jest.fn(),
    notify: jest.fn(),
}));

import Purchase, { CONTINUITY_PURCHASE_ERROR_CODES, isContinuityPurchaseError } from '../Purchase';
import OpenContract from '../OpenContract';
import Ticks from '../Ticks';
import { BEFORE_PURCHASE, DURING_PURCHASE, STOP } from '../state/constants';
import { api_base } from '../../../api/api-base';

const createPurchaseEngine = () => {
    const Engine = Purchase(class {});
    const engine = new Engine();
    engine.store = {
        dispatch: jest.fn(),
        getState: jest.fn(() => ({ scope: BEFORE_PURCHASE })),
    };
    engine.tradeOptions = {
        amount: 1,
        basis: 'stake',
        currency: 'USD',
        duration: 1,
        duration_unit: 't',
        symbol: 'R_10',
    };
    engine.options = { symbol: 'R_10', timeMachineEnabled: false };
    engine.accountInfo = { loginid: 'VRTC1' };
    engine.runtimeSessionId = 1;
    engine.runtimeMonitorsStopped = false;
    engine.getRuntimeSessionId = jest.fn(() => engine.runtimeSessionId);
    engine.is_proposal_subscription_required = false;
    engine.prepareManagedStakeForPurchase = jest.fn();
    engine.buyWithFastContractStream = jest.fn(() =>
        Promise.resolve({
            buy: {
                buy_price: 1,
                contract_id: 'contract-1',
                longcode: 'test contract',
                transaction_id: 'transaction-1',
            },
        })
    );
    engine.subscribeOpenContractSilently = jest.fn();
    engine.ensureOpenContractStream = jest.fn(() => Promise.resolve(true));
    engine.updateAndReturnTotalRuns = jest.fn(() => 1);
    engine.completePredictionHedgeAutoMarketPurchase = jest.fn();
    return engine;
};

describe('Default Bot purchase routing', () => {
    it('keeps the legacy Normal purchase on the workspace symbol', async () => {
        const engine = createPurchaseEngine();

        await engine.purchase('CALL');

        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(1);
        expect(engine.prepareManagedStakeForPurchase).toHaveBeenCalledTimes(1);
        expect(engine.buyWithFastContractStream.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                parameters: expect.objectContaining({ contract_type: 'CALL', symbol: 'R_10' }),
            })
        );
        expect(engine.ensureOpenContractStream).toHaveBeenCalledTimes(1);
        expect(engine.subscribeOpenContractSilently).not.toHaveBeenCalled();
    });

    it('falls back to a contract-specific stream when the Normal runtime stream is unavailable', async () => {
        const engine = createPurchaseEngine();
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        engine.store.dispatch.mockImplementation(() => {
            scope = DURING_PURCHASE;
        });
        engine.ensureOpenContractStream.mockResolvedValue(false);

        await engine.purchase('CALL');
        await Promise.resolve();

        expect(engine.subscribeOpenContractSilently).toHaveBeenCalledWith('contract-1');
    });

    it('passes an Auto-Market signal symbol and action into the same purchase path', async () => {
        const engine = createPurchaseEngine();
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        engine.store.dispatch.mockImplementation(() => {
            scope = DURING_PURCHASE;
        });
        engine.defaultBotStrategyPendingExecution = {
            actions: [{ contract: 'DIGITODD' }],
            pathId: 'path-1',
            signalKey: 'signal-1',
            symbol: 'R_50',
        };
        engine.beginPredictionHedgeAutoMarketPurchase = jest.fn(() => ({ symbol: 'R_50' }));

        await engine.purchaseDefaultStrategyActions('CALL');

        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(1);
        expect(engine.buyWithFastContractStream.mock.calls[0][0]).toEqual(
            expect.objectContaining({
                parameters: expect.objectContaining({ contract_type: 'DIGITODD', symbol: 'R_50' }),
            })
        );
        expect(engine.completePredictionHedgeAutoMarketPurchase).toHaveBeenCalledTimes(1);
        expect(engine.defaultBotStrategyPendingExecution).toBeNull();
    });

    it('keeps the current execution alive when a selected proposal expires before purchase', async () => {
        const engine = createPurchaseEngine();
        engine.is_proposal_subscription_required = true;
        engine.selectProposal = jest.fn(() => ({ id: 'stale-proposal', askPrice: 1 }));
        engine.renewProposalsAfterPurchase = jest.fn();
        engine.buyWithFastContractStream = jest
            .fn()
            .mockRejectedValueOnce({ error: { code: 'PriceMoved', message: 'The price moved.' } })
            .mockResolvedValueOnce({
                buy: {
                    buy_price: 1,
                    contract_id: 'contract-after-refresh',
                    longcode: 'fresh direct contract',
                    transaction_id: 'transaction-after-refresh',
                },
            });

        await engine.purchase('CALL');

        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(2);
        expect(engine.buyWithFastContractStream.mock.calls[0][0]).toEqual({
            buy: 'stale-proposal',
            price: 1,
        });
        expect(engine.buyWithFastContractStream.mock.calls[1][0]).toEqual(
            expect.objectContaining({
                buy: '1',
                parameters: expect.objectContaining({ contract_type: 'CALL', symbol: 'R_10' }),
            })
        );
        expect(engine.store.dispatch).toHaveBeenCalledTimes(1);
    });

    it('classifies only transient purchase failures as continuity retries', () => {
        CONTINUITY_PURCHASE_ERROR_CODES.forEach(code => {
            expect(isContinuityPurchaseError({ error: { code } })).toBe(true);
        });
        expect(isContinuityPurchaseError({ error: { code: 'InsufficientBalance' } })).toBe(false);
        expect(isContinuityPurchaseError({ error: { code: 'InputValidationFailed' } })).toBe(false);
    });

    it('blocks an old session immediately before its delayed buy is sent', async () => {
        const engine = createPurchaseEngine();
        const oldSessionId = engine.runtimeSessionId;
        engine.runtimeSessionId += 1;

        await engine.purchase('CALL', { runtimeSessionId: oldSessionId });

        expect(engine.buyWithFastContractStream).not.toHaveBeenCalled();
        expect(engine.store.dispatch).not.toHaveBeenCalled();
    });

    it('isolates a response that arrives after its runtime session was replaced', async () => {
        const engine = createPurchaseEngine();
        let releaseBuy;
        engine.buyWithFastContractStream = jest.fn(
            () =>
                new Promise(resolve => {
                    releaseBuy = resolve;
                })
        );
        const purchase = engine.purchase('CALL');
        engine.runtimeSessionId += 1;
        releaseBuy({
            buy: {
                buy_price: 1,
                contract_id: 'stale-contract',
                longcode: 'stale contract',
                transaction_id: 'stale-transaction',
            },
        });

        await expect(purchase).resolves.toMatchObject({ buy: { contract_id: 'stale-contract' } });
        expect(engine.store.dispatch).not.toHaveBeenCalled();
        expect(engine.subscribeOpenContractSilently).toHaveBeenCalledWith('stale-contract');
        expect(engine.detachedRuntimeContractIds.has('stale-contract')).toBe(true);
    });

    it('does not continue a bulk retry after its runtime session is replaced', async () => {
        const engine = createPurchaseEngine();
        engine.buyWithFastContractStream = jest.fn().mockImplementation(() => {
            engine.runtimeSessionId += 1;
            return Promise.reject({ error: { code: 'PriceMoved', message: 'The price moved.' } });
        });

        await expect(engine.purchaseBulk('CALL', 2)).resolves.toEqual([]);

        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(1);
        expect(engine.store.dispatch).not.toHaveBeenCalled();
    });

    it('keeps a fast-tick response in the live chain when an open-contract update moved the scope', async () => {
        const engine = createPurchaseEngine();
        engine.options = { ...engine.options, fastTickExecutionEnabled: true };
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        let releaseBuy;
        engine.buyWithFastContractStream = jest.fn(
            () =>
                new Promise(resolve => {
                    releaseBuy = resolve;
                })
        );
        engine.prepareFastTickNextPurchase = jest.fn();

        const purchase = engine.purchase('CALL');
        // An open-contract update for the previous contract flips the scope to
        // DURING_PURCHASE while the buy is in flight.
        scope = DURING_PURCHASE;
        releaseBuy({
            buy: {
                buy_price: 1,
                contract_id: 'live-contract',
                longcode: 'live contract',
                transaction_id: 'live-transaction',
            },
        });

        await purchase;

        expect(engine.detachedRuntimeContractIds?.has('live-contract')).not.toBe(true);
        expect(engine.contractId).toBe('live-contract');
        expect(engine.bulkContractIds).toContain('live-contract');
        expect(engine.prepareFastTickNextPurchase).toHaveBeenCalledTimes(1);
        expect(engine.subscribeOpenContractSilently).toHaveBeenCalledWith('live-contract');
    });

    it('keeps a fast-tick response live when a settlement sell transiently parked the scope on STOP', async () => {
        const engine = createPurchaseEngine();
        engine.options = { ...engine.options, fastTickExecutionEnabled: true };
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        let releaseBuy;
        engine.buyWithFastContractStream = jest.fn(
            () =>
                new Promise(resolve => {
                    releaseBuy = resolve;
                })
        );
        engine.prepareFastTickNextPurchase = jest.fn();

        const purchase = engine.purchase('CALL');
        // The previous contract settled while After Purchase blocks were
        // running: sell() transiently moved the scope to STOP.
        scope = STOP;
        releaseBuy({
            buy: {
                buy_price: 1,
                contract_id: 'transient-stop-contract',
                longcode: 'transient stop contract',
                transaction_id: 'transient-stop-transaction',
            },
        });

        await purchase;

        expect(engine.detachedRuntimeContractIds?.has('transient-stop-contract')).not.toBe(true);
        expect(engine.contractId).toBe('transient-stop-contract');
        expect(engine.prepareFastTickNextPurchase).toHaveBeenCalledTimes(1);
    });

    it('still detaches a fast-tick response after its runtime session was replaced', async () => {
        const engine = createPurchaseEngine();
        engine.options = { ...engine.options, fastTickExecutionEnabled: true };
        let releaseBuy;
        engine.buyWithFastContractStream = jest.fn(
            () =>
                new Promise(resolve => {
                    releaseBuy = resolve;
                })
        );

        const purchase = engine.purchase('CALL');
        engine.runtimeSessionId += 1;
        releaseBuy({
            buy: {
                buy_price: 1,
                contract_id: 'stale-fast-contract',
                longcode: 'stale fast contract',
                transaction_id: 'stale-fast-transaction',
            },
        });

        await expect(purchase).resolves.toMatchObject({ buy: { contract_id: 'stale-fast-contract' } });
        expect(engine.detachedRuntimeContractIds.has('stale-fast-contract')).toBe(true);
        expect(engine.subscribeOpenContractSilently).toHaveBeenCalledWith('stale-fast-contract');
    });

    it('keeps the strict scope contract for a normal-mode response that lands off BEFORE_PURCHASE', async () => {
        const engine = createPurchaseEngine();
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        let releaseBuy;
        engine.buyWithFastContractStream = jest.fn(
            () =>
                new Promise(resolve => {
                    releaseBuy = resolve;
                })
        );

        const purchase = engine.purchase('CALL');
        scope = DURING_PURCHASE;
        releaseBuy({
            buy: {
                buy_price: 1,
                contract_id: 'normal-mode-contract',
                longcode: 'normal mode contract',
                transaction_id: 'normal-mode-transaction',
            },
        });

        await expect(purchase).resolves.toMatchObject({ buy: { contract_id: 'normal-mode-contract' } });
        expect(engine.detachedRuntimeContractIds.has('normal-mode-contract')).toBe(true);
    });

    it('dispatches every repeated custom hedge leg once with its own barrier', async () => {
        const engine = createPurchaseEngine();
        const predictions = [1, 2, 3, 4, 6];
        engine.options = {
            ...engine.options,
            contractTypes: predictions.map(() => 'DIGITMATCH'),
            fastTickExecutionEnabled: true,
        };
        engine.predictionHedgeConfig = {
            enabled: true,
            mode: 'custom',
            contracts: predictions.map(() => 'DIGITMATCH'),
            predictions,
            predictionSources: predictions.map(() => ({ target: 'custom', lookback: 1000 })),
            legTradeOptions: predictions.map(() => ({ duration: 1, duration_unit: 't' })),
        };
        engine.scheduleHedgePairSettlementRecovery = jest.fn();
        engine.buyWithFastContractStream = jest.fn(options => {
            const index = engine.buyWithFastContractStream.mock.calls.length;
            return Promise.resolve({
                buy: {
                    buy_price: 1,
                    contract_id: `contract-${index}`,
                    longcode: `test contract ${index}`,
                    transaction_id: `transaction-${index}`,
                },
                options,
            });
        });

        await engine.purchaseConfiguredContracts('DIGITMATCH', {
            autoMarketPurchase: { symbol: '1HZ50V', digits: [1, 2, 3, 4, 6] },
        });

        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(predictions.length);
        expect(
            engine.buyWithFastContractStream.mock.calls.map(([options]) => ({
                barrier: options.parameters.barrier,
                contract: options.parameters.contract_type,
                dateStart: options.parameters.date_start,
                symbol: options.parameters.symbol,
            }))
        ).toEqual(
            predictions.map(prediction => ({
                barrier: prediction,
                contract: 'DIGITMATCH',
                dateStart: undefined,
                symbol: '1HZ50V',
            }))
        );
    });

    it('uses Custom Hedging leg contracts instead of the parent Trade Parameters contract', async () => {
        const engine = createPurchaseEngine();
        let scope = BEFORE_PURCHASE;
        engine.store.getState.mockImplementation(() => ({ scope }));
        engine.store.dispatch.mockImplementation(() => {
            scope = DURING_PURCHASE;
        });
        engine.options = {
            ...engine.options,
            contractTypes: ['CALL'],
            fastTickExecutionEnabled: true,
        };
        engine.predictionHedgeConfig = {
            enabled: true,
            mode: 'custom',
            contracts: ['DIGITOVER', 'DIGITUNDER'],
            predictions: [6, 3],
            predictionSources: [
                { target: 'custom', lookback: 1000 },
                { target: 'custom', lookback: 1000 },
            ],
            legTradeOptions: [
                { duration: 1, duration_unit: 't' },
                { duration: 1, duration_unit: 't' },
            ],
        };
        engine.scheduleHedgePairSettlementRecovery = jest.fn();

        await engine.purchaseConfiguredContracts('CALL');

        expect(engine.prepareManagedStakeForPurchase).toHaveBeenCalledTimes(1);
        expect(engine.buyWithFastContractStream).toHaveBeenCalledTimes(2);
        expect(
            engine.buyWithFastContractStream.mock.calls.map(([options]) => ({
                barrier: options.parameters.barrier,
                contract: options.parameters.contract_type,
            }))
        ).toEqual([
            { barrier: 6, contract: 'DIGITOVER' },
            { barrier: 3, contract: 'DIGITUNDER' },
        ]);
        expect(engine.configuredHedgePurchasePending).toBe(false);
    });
});

describe('Default Bot Auto-Market signal reservation', () => {
    it('restores the accepted strategy action while entry analysis is bypassed', () => {
        const Engine = Ticks(class {});
        const engine = new Engine();
        engine.shouldBypassPredictionHedgeEntry = jest.fn(() => true);
        engine.stageDefaultBotStrategyImmediateExecution = jest.fn(() => false);
        engine.stagePredictionHedgeRecoveryStrategyExecution = jest.fn(() => true);

        expect(engine.isUniversalEntryTrigger({ mode: 'default_strategy' })).toBe(true);
        expect(engine.stagePredictionHedgeRecoveryStrategyExecution).toHaveBeenCalledTimes(1);
    });

    it('allows a confirmed candidate to be consumed only once', () => {
        const Engine = Ticks(class {});
        const engine = new Engine();
        engine.predictionHedgeAutoMarketCandidate = {
            symbol: 'R_50',
            displayName: 'Volatility 50 Index',
            tickKey: '100:123.45',
            digits: [4, 5],
            actions: [{ contract: 'DIGITODD' }],
            consumed: false,
        };
        engine.predictionHedgeAutoMarketMonitor = { purchasePending: false };
        engine.canEvaluatePredictionHedgeSignal = jest.fn(() => true);
        engine.acceptPredictionHedgeEntrySignal = jest.fn();

        expect(engine.isUniversalEntryTrigger({ mode: 'default_strategy', autoMarketMonitor: true })).toBe(true);
        expect(engine.isUniversalEntryTrigger({ mode: 'default_strategy', autoMarketMonitor: true })).toBe(false);
        expect(engine.predictionHedgeAutoMarketCandidate.consumed).toBe(true);
        expect(engine.predictionHedgeAutoMarketPurchaseContext.symbol).toBe('R_50');
    });
});

describe('Default Bot market tick binding', () => {
    it('switches the analysis symbol even when an older history promise exists', async () => {
        const Engine = Ticks(class {});
        const stopMonitor = jest.fn(() => Promise.resolve());
        const monitor = jest.fn(() => Promise.resolve('new-listener'));
        const engine = new Engine();
        engine.symbol = 'R_10';
        engine.tickListenerKey = 'old-listener';
        engine.runtimeSessionId = 4;
        engine.getRuntimeSessionId = jest.fn(() => 4);
        engine.$scope = {
            ticksService: {
                monitor,
                stopMonitor,
                ticks_history_promise: Promise.resolve(),
            },
        };

        const switching = engine.watchTicks('R_50');
        expect(engine.symbol).toBe('R_50');
        await switching;

        expect(stopMonitor).toHaveBeenCalledWith({ symbol: 'R_10', key: 'old-listener' });
        expect(monitor).toHaveBeenCalledWith({ symbol: 'R_50', callback: expect.any(Function) });
        expect(engine.tickListenerKey).toBe('new-listener');
    });
});

describe('Detached runtime contract isolation', () => {
    it('records settlement without advancing the active runtime state', () => {
        const Engine = OpenContract(class {});
        const engine = new Engine();
        engine.detachedRuntimeContractIds = new Set(['stale-contract']);
        engine.store = { dispatch: jest.fn() };

        engine.handleOpenContract({
            contract_id: 'stale-contract',
            currency: 'USD',
            is_sold: 1,
            sell_price: 1.8,
            status: 'sold',
            transaction_ids: { sell: 'stale-sell' },
        });

        expect(engine.detachedRuntimeContractIds.has('stale-contract')).toBe(false);
        expect(engine.store.dispatch).not.toHaveBeenCalled();
    });
});

describe('Normal Trade open-contract stream', () => {
    const originalApi = api_base.api;

    afterEach(() => {
        api_base.api = originalApi;
    });

    it('reuses one stream and forgets it when the runtime stops', async () => {
        const forget = jest.fn(() => Promise.resolve());
        api_base.api = {
            forget,
            send: jest.fn(() => Promise.resolve({ subscription: { id: 'open-contract-stream' } })),
        };
        const Engine = OpenContract(class {});
        const engine = new Engine();
        engine.isRuntimeMonitorStopped = jest.fn(() => false);
        engine.handleOpenContract = jest.fn();

        await expect(engine.ensureOpenContractStream()).resolves.toBe(true);
        await expect(engine.ensureOpenContractStream()).resolves.toBe(true);
        expect(api_base.api.send).toHaveBeenCalledTimes(1);

        engine.stopOpenContractStream();
        expect(forget).toHaveBeenCalledWith('open-contract-stream');
    });

    it('keeps settlement subscribed after stop until the accepted contract closes', async () => {
        const forget = jest.fn(() => Promise.resolve());
        api_base.api = {
            forget,
            send: jest.fn(() => Promise.resolve({ subscription: { id: 'open-contract-stream' } })),
        };
        const Engine = OpenContract(class {});
        const engine = new Engine();
        engine.contractId = 'accepted-contract';
        engine.bulkContractIds = [];
        engine.defaultBotStrategyActiveContracts = new Map();
        engine.isRuntimeMonitorStopped = jest.fn(() => true);
        engine.data = {};
        engine.store = { dispatch: jest.fn() };
        engine.expectedContractId = contractId => contractId === engine.contractId;
        engine.updateTotals = jest.fn();
        engine.clearCandleOpenTradeCountdown = jest.fn();

        engine.openContractStreamId = 'open-contract-stream';
        expect(engine.stopOpenContractStreamWhenIdle()).toBe(false);
        expect(forget).not.toHaveBeenCalled();

        engine.handleOpenContract({
            contract_id: 'accepted-contract',
            currency: 'USD',
            is_sold: 1,
            sell_price: 1.8,
            status: 'sold',
            transaction_ids: { sell: 'settlement' },
        });

        expect(forget).toHaveBeenCalledWith('open-contract-stream');
    });
});

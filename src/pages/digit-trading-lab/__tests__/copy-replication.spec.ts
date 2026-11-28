// ═══════════════════════════════════════════════════════════════════
// Copy trading replication — Trading Lab parallel mirror dispatch.
// Verifies: every purchase (manual single + hedge batch) fires the mirror
// dispatch with the exact contract parameters and a stable pre-generated
// source id; the dispatch runs IN PARALLEL with the trader's own WebSocket
// buy and never replaces or delays it; a rejected/failed buy aborts its
// own dispatch with the SAME source id (at-most-once, no re-buys); the
// proposal envelope keys (`proposal`, `subscribe`) never leak into the
// mirrored parameters.
// ═══════════════════════════════════════════════════════════════════

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

let sourceIdCounter = 0;
const mockNotifyPurchase = jest.fn().mockResolvedValue(undefined);
const mockAbortExecution = jest.fn().mockResolvedValue(undefined);

jest.mock('@/services/copy-trading-service', () => ({
    notifyCopyTradingPurchase: (...args: unknown[]) => mockNotifyPurchase(...args),
    abortCopyTradingExecution: (...args: unknown[]) => mockAbortExecution(...args),
    makeCopySourceTransactionId: () => `src-${(sourceIdCounter += 1)}`,
}));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { purchaseDigitContract, purchaseDigitContractsBatch } from '../digit-trading-engine';

const installApi = (send: jest.Mock) => {
    (api_base as unknown as { api: unknown }).api = {
        send,
        onMessage: jest.fn(() => ({ subscribe: jest.fn(() => ({ unsubscribe: jest.fn() })) })),
    };
};

const resetApi = () => {
    (api_base as unknown as { api: unknown }).api = null;
};

/** The mirroring dispatch is fire-and-forget (dynamic import + promise). Flush
 * the microtask chain so the mock records its call before assertions. */
const flushAsync = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

beforeEach(() => {
    sourceIdCounter = 0;
    mockNotifyPurchase.mockClear();
    mockAbortExecution.mockClear();
});

beforeEach(resetApi);
afterEach(resetApi);

describe('copy trading replication — parallel mirror dispatch', () => {
    it('dispatches the exact accepted parameters with a pre-generated source id while the buy proceeds', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({
                buy: {
                    contract_id: 'c-1',
                    buy_price: '0.35',
                    payout: '0.63',
                    balance_after: '100',
                    transaction_ids: { buy: '501' },
                },
            });
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'CALL',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toBeUndefined();
        // The trader's own WebSocket buy ALWAYS ran — the dispatch never
        // replaces or delays it.
        expect(send).toHaveBeenCalledWith(expect.objectContaining({ buy: 'p-1' }));
        await flushAsync();
        expect(mockNotifyPurchase).toHaveBeenCalledTimes(1);
        expect(mockNotifyPurchase).toHaveBeenCalledWith(
            {
                amount: 10,
                basis: 'stake',
                contract_type: 'CALL',
                currency: 'USD',
                duration: 1,
                duration_unit: 't',
                symbol: 'R_100',
            },
            'src-1',
            { independentTrader: true }
        );
        // An accepted purchase never aborts its own dispatch.
        expect(mockAbortExecution).not.toHaveBeenCalled();
    });

    it('aborts its dispatch with the SAME source id when the buy is rejected', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-2', ask_price: '0.35' } })
            .mockResolvedValueOnce({ error: { code: 'RateLimit', message: 'Too many purchases' } });
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'PUT',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toContain('Buy rejected');
        await flushAsync();
        // Rejected trader purchases must never fan out to copiers.
        expect(mockNotifyPurchase).not.toHaveBeenCalled();
        expect(mockAbortExecution).toHaveBeenCalledTimes(1);
        expect(mockAbortExecution).toHaveBeenCalledWith('src-1');
    });

    it('aborts its dispatch when the buy request throws (connection failure)', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-2c', ask_price: '0.35' } })
            .mockRejectedValueOnce(new Error('socket closed'));
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'PUT',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toContain('Buy failed');
        await flushAsync();
        expect(mockAbortExecution).toHaveBeenCalledTimes(1);
        expect(mockAbortExecution).toHaveBeenCalledWith('src-1');
    });

    it('aborts its dispatch when the buy response carries no buy payload', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-2d', ask_price: '0.35' } })
            .mockResolvedValueOnce({});
        installApi(send);

        const result = await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 10,
            contractType: 'PUT',
            duration: 1,
            durationUnit: 't',
        });

        expect(result?.error).toContain('No buy response');
        await flushAsync();
        expect(mockAbortExecution).toHaveBeenCalledTimes(1);
        expect(mockAbortExecution).toHaveBeenCalledWith('src-1');
    });

    it('mirrors barrier digit contracts with the barrier included', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-4', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'c-4', buy_price: '0.35', transaction_ids: { buy: 777 } } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_100',
            currency: 'USD',
            stake: 1,
            contractType: 'DIGITOVER',
            barrier: 5,
            duration: 1,
            durationUnit: 't',
        });

        await flushAsync();
        expect(mockNotifyPurchase).toHaveBeenCalledWith(
            {
                amount: 1,
                barrier: '5',
                basis: 'stake',
                contract_type: 'DIGITOVER',
                currency: 'USD',
                duration: 1,
                duration_unit: 't',
                symbol: 'R_100',
            },
            'src-1',
            { independentTrader: true }
        );
    });

    it('mirrors High/Low Tick purchases through underlying_symbol + selected_tick', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'p-5', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'hlt-1', buy_price: '0.35', transaction_ids: { buy: 601 } } });
        installApi(send);

        await purchaseDigitContract({
            symbol: 'R_10',
            currency: 'USD',
            stake: 1,
            contractType: 'TICKHIGH',
            selectedTick: 5,
            duration: 5,
            durationUnit: 't',
        });

        await flushAsync();
        const [parameters] = mockNotifyPurchase.mock.calls[0];
        expect(parameters).toEqual({
            amount: 1,
            basis: 'stake',
            contract_type: 'TICKHIGH',
            currency: 'USD',
            duration: 5,
            duration_unit: 't',
            underlying_symbol: 'R_10',
            selected_tick: 5,
        });
        expect((parameters as Record<string, unknown>).symbol).toBeUndefined();
    });

    it('dispatches once per hedge leg with each leg\u2019s own contract shape and source id', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'hp-1', ask_price: '0.35' } })
            .mockResolvedValueOnce({ proposal: { id: 'hp-2', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'h-1', buy_price: '0.35', transaction_ids: { buy: 901 } } })
            .mockResolvedValueOnce({ buy: { contract_id: 'h-2', buy_price: '0.35', transaction_ids: { buy: 902 } } });
        installApi(send);

        const results = await purchaseDigitContractsBatch([
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 1,
                contractType: 'DIGITOVER',
                barrier: 5,
                duration: 1,
                durationUnit: 't',
            },
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 1,
                contractType: 'DIGITUNDER',
                barrier: 4,
                duration: 1,
                durationUnit: 't',
            },
        ]);

        expect(results.every(item => !item.error)).toBe(true);
        await flushAsync();
        expect(mockNotifyPurchase).toHaveBeenCalledTimes(2);
        expect(mockNotifyPurchase).toHaveBeenCalledWith(
            expect.objectContaining({ contract_type: 'DIGITOVER', barrier: '5' }),
            'src-1',
            { independentTrader: true }
        );
        expect(mockNotifyPurchase).toHaveBeenCalledWith(
            expect.objectContaining({ contract_type: 'DIGITUNDER', barrier: '4' }),
            'src-2',
            { independentTrader: true }
        );
        // Both legs accepted — no aborts.
        expect(mockAbortExecution).not.toHaveBeenCalled();
        // The proposal envelope key must never leak into mirrored parameters.
        for (const call of mockNotifyPurchase.mock.calls) {
            expect((call[0] as Record<string, unknown>).proposal).toBeUndefined();
        }
    });

    it('aborts ONLY the failed hedge leg\u2019s dispatch', async () => {
        const send = jest.fn()
            .mockResolvedValueOnce({ proposal: { id: 'hp-3', ask_price: '0.35' } })
            .mockResolvedValueOnce({ proposal: { id: 'hp-4', ask_price: '0.35' } })
            .mockResolvedValueOnce({ buy: { contract_id: 'h-1', buy_price: '0.35', transaction_ids: { buy: 911 } } })
            .mockResolvedValueOnce({ error: { code: 'InsufficientBalance', message: 'Insufficient balance' } });
        installApi(send);

        const results = await purchaseDigitContractsBatch([
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 1,
                contractType: 'DIGITOVER',
                barrier: 5,
                duration: 1,
                durationUnit: 't',
            },
            {
                symbol: 'R_100',
                currency: 'USD',
                stake: 1,
                contractType: 'DIGITUNDER',
                barrier: 4,
                duration: 1,
                durationUnit: 't',
            },
        ]);

        expect(results[0].error).toBeUndefined();
        expect(results[1].error).toContain('Hedge buy failed');
        await flushAsync();
        // Leg one was accepted and keeps its dispatch; leg two aborted its own.
        expect(mockAbortExecution).toHaveBeenCalledTimes(1);
        expect(mockAbortExecution).toHaveBeenCalledWith('src-2');
        expect(mockNotifyPurchase.mock.calls[0][1]).toBe('src-1');
        expect(mockNotifyPurchase).toHaveBeenCalledTimes(1);
    });
});

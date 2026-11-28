jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/services/copy-trading-service', () => ({
    notifyCopyTradingPurchase: jest.fn(),
    makeCopySourceTransactionId: () => 'test-source',
}));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { clearHotProposalSubscriptions, purchaseDigitContract } from '../digit-trading-engine';

describe('purchase latency bounds', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => { clearHotProposalSubscriptions(); jest.useRealTimers(); });

    const params = { symbol: 'R_100', currency: 'USD', stake: 0.35,
        contractType: 'DIGITEVEN', duration: 1, durationUnit: 't' as const };

    it.each(['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'CALL', 'PUT'])(
        'requests only one quote before the cold %s buy, then warms the stream', async contractType => {
            const events: string[] = [];
            const send = jest.fn((request: Record<string, unknown>) => {
                events.push(request.buy ? 'buy' : request.subscribe ? 'stream' : 'quote');
                if (request.buy) return Promise.resolve({ buy: { contract_id: 12345, buy_price: 0.35 } });
                return Promise.resolve({ proposal: { id: request.subscribe ? 'hot' : 'fresh', ask_price: 0.35 },
                    ...(request.subscribe ? { subscription: { id: 'hot-stream' } } : {}) });
            });
            (api_base as any).api = { send, onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }) };
            const result = await purchaseDigitContract({ ...params, contractType }, { useHotProposal: true });
            expect(result?.contract_id).toBe(12345);
            expect(events).toEqual(['quote', 'buy', 'stream']);
            expect(send).toHaveBeenCalledWith({ buy: 'fresh', price: 0.35 });
        });

    it('never waits for a silent subscribed quote, including the next purchase', async () => {
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.subscribe) return new Promise(() => undefined);
            if (request.buy) return Promise.resolve({ buy: { contract_id: 12345, buy_price: 0.35 } });
            return Promise.resolve({ proposal: { id: 'fresh', ask_price: 0.35 } });
        });
        (api_base as any).api = { send, onMessage: jest.fn() };
        for (let count = 0; count < 2; count++) {
            expect((await purchaseDigitContract(params, { useHotProposal: true }))?.contract_id).toBe(12345);
        }
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(2);
        expect(send.mock.calls.filter(([request]) => request.subscribe)).toHaveLength(1);
    });

    it('reuses the warmed quote without another fresh quote request', async () => {
        const send = jest.fn((request: Record<string, unknown>) => Promise.resolve(request.buy
            ? { buy: { contract_id: 12345, buy_price: 0.35 } }
            : { proposal: { id: request.subscribe ? 'hot' : 'fresh', ask_price: 0.35 },
                ...(request.subscribe ? { subscription: { id: 'hot-stream' } } : {}) }));
        (api_base as any).api = { send, onMessage: () => ({ subscribe: () => ({ unsubscribe: jest.fn() }) }) };
        await purchaseDigitContract(params, { useHotProposal: true });
        await jest.advanceTimersByTimeAsync(0);
        await purchaseDigitContract(params, { useHotProposal: true });
        expect(send).toHaveBeenCalledWith({ buy: 'hot', price: 0.35 });
        expect(send.mock.calls.filter(([request]) => request.proposal && !request.subscribe)).toHaveLength(1);
    });

    it('does not buy or warm a stream when Stop cancels the initial quote', async () => {
        let acknowledge: (value: unknown) => void = () => undefined;
        const send = jest.fn(() => new Promise(resolve => { acknowledge = resolve; }));
        (api_base as any).api = { send };
        const controller = new AbortController();
        const purchase = purchaseDigitContract(params, { useHotProposal: true, signal: controller.signal });
        await jest.advanceTimersByTimeAsync(0);
        controller.abort();
        acknowledge({ proposal: { id: 'late', ask_price: 0.35 } });
        expect((await purchase)?.error).toContain('cancelled');
        expect(send).toHaveBeenCalledTimes(1);
    });

    it.each(['Stop', 'account switch'])('keeps an accepted receipt but does not warm after %s', async reason => {
        let acceptBuy: (value: unknown) => void = () => undefined;
        const send = jest.fn((request: Record<string, unknown>) => request.buy
            ? new Promise(resolve => { acceptBuy = resolve; })
            : Promise.resolve({ proposal: { id: 'fresh', ask_price: 0.35 } }));
        const replacementSend = jest.fn();
        (api_base as any).api = { send };
        const controller = new AbortController();
        const purchase = purchaseDigitContract(params, { useHotProposal: true, signal: controller.signal });
        await jest.advanceTimersByTimeAsync(0);
        if (reason === 'Stop') controller.abort();
        else (api_base as any).api = { send: replacementSend };
        acceptBuy({ buy: { contract_id: 12345, buy_price: 0.35 } });
        expect((await purchase)?.contract_id).toBe(12345);
        expect(send.mock.calls.filter(([request]) => request.subscribe)).toHaveLength(0);
        expect(replacementSend).not.toHaveBeenCalled();
    });

    it('does not warm a stream for callers that did not opt into hot proposals', async () => {
        const send = jest.fn((request: Record<string, unknown>) => Promise.resolve(request.buy
            ? { buy: { contract_id: 12345, buy_price: 0.35 } }
            : { proposal: { id: 'fresh', ask_price: 0.35 } }));
        (api_base as any).api = { send };
        await purchaseDigitContract(params);
        expect(send.mock.calls.filter(([request]) => request.subscribe)).toHaveLength(0);
    });

    it('retains the accepted receipt when optional stream warming fails', async () => {
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.subscribe) return Promise.reject(new Error('Quote stream unavailable'));
            return Promise.resolve(request.buy
                ? { buy: { contract_id: 12345, buy_price: 0.35 } }
                : { proposal: { id: 'fresh', ask_price: 0.35 } });
        });
        (api_base as any).api = { send };
        expect((await purchaseDigitContract(params, { useHotProposal: true }))?.contract_id).toBe(12345);
        await jest.advanceTimersByTimeAsync(0);
        expect(send.mock.calls.filter(([request]) => request.buy)).toHaveLength(1);
    });

    it('forgets a late warm-stream acknowledgment after Stop without resurrecting its listener', async () => {
        let acknowledge: (value: unknown) => void = () => undefined;
        const onMessage = jest.fn(() => ({ subscribe: jest.fn() }));
        const send = jest.fn((request: Record<string, unknown>) => {
            if (request.subscribe) return new Promise(resolve => { acknowledge = resolve; });
            if (request.buy) return Promise.resolve({ buy: { contract_id: 12345, buy_price: 0.35 } });
            return Promise.resolve({ proposal: { id: 'fresh', ask_price: 0.35 } });
        });
        (api_base as any).api = { send, onMessage };
        await purchaseDigitContract(params, { useHotProposal: true });
        clearHotProposalSubscriptions();
        acknowledge({ proposal: { id: 'late', ask_price: 0.35 }, subscription: { id: 'late-stream' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(onMessage).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledWith({ forget: 'late-stream' });
    });
});

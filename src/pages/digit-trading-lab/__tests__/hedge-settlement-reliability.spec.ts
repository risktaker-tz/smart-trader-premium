/**
 * Hedge settlement reliability — the "purchased but never settled" guards.
 *
 * A purchased contract is real money: its settlement must reach the lab
 * (journal, session accounting, money management, next-hedge scheduling)
 * no matter what happens to the socket between the buy and the expiry.
 * These tests pin the guarantees:
 *   1. Real-time push settlement lands (baseline).
 *   2. Poll-only settlement lands when the push is missed.
 *   3. A streak of failed reads (thrown OR API-error responses) forces a
 *      rate-limited connection revival, after which the settlement still
 *      lands — and a permanently broken transport can delay a settlement
 *      but can never fabricate one.
 *   4. A ZOMBIE socket whose reads hang forever (no throw, no response)
 *      is caught by the hard read timeout and revived the same way.
 *   5. After a revival the push is re-bound and the subscription request
 *      re-sent on the fresh socket.
 *   6. Past the expected settle time the backstop escalates on any
 *      further transport suspicion, but never disturbs a healthy read
 *      stream and never fabricates an outcome.
 */
jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));
jest.mock('@/services/copy-trading-service', () => ({ notifyCopyTradingSettlement: jest.fn() }));

import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { subscribeToContractSettlement } from '../digit-trading-engine';

type AnyRecord = Record<string, unknown>;

const POLL_INTERVAL_MS = 25;

let fakeClockBase = 1_700_000_000_000;

describe('settlement reliability (push, poll, revival, no fabrication)', () => {
    let pushHandlers: Set<(message: unknown) => void>;
    let sendMock: jest.Mock;
    let initMock: jest.Mock;

    // One push-stream registry per socket instance — several settlement
    // subscriptions can be attached to the same stream at once (both legs
    // of a hedge, a hedge leg plus a single contract).
    const freshApi = (sendImpl: (request: AnyRecord) => Promise<AnyRecord>) => {
        pushHandlers = new Set();
        sendMock = jest.fn(sendImpl);
        const subscribeMock = jest.fn((handler: (message: unknown) => void) => {
            pushHandlers.add(handler);
            return { unsubscribe: () => { pushHandlers.delete(handler); } };
        });
        return {
            send: sendMock,
            onMessage: jest.fn(() => ({ subscribe: subscribeMock })),
        };
    };

    const installApi = (sendImpl: (request: AnyRecord) => Promise<AnyRecord>) => {
        initMock = jest.fn().mockResolvedValue(undefined);
        (api_base as unknown as { api: unknown; init: jest.Mock }).api = freshApi(sendImpl);
        (api_base as unknown as { init: jest.Mock }).init = initMock;
    };

    // Simulates what api_base.init(true) really does: replace the socket
    // instance with a fresh one. The watcher must re-bind its push and
    // re-send its subscription on the new instance.
    const swapApi = (sendImpl: (request: AnyRecord) => Promise<AnyRecord>) => {
        (api_base as unknown as { api: unknown }).api = freshApi(sendImpl);
    };

    const push = (payload: unknown) => {
        [...pushHandlers].forEach(handler => handler({ data: payload }));
    };

    beforeEach(() => {
        jest.useFakeTimers();
        // Each test gets its own revival-rate-limit window (the limiter is
        // module-wide by design — concurrent hedge legs share one clock).
        fakeClockBase += 60_000;
        jest.setSystemTime(fakeClockBase);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    it('consumes an already-settled subscription snapshot even when push and polls are unavailable', async () => {
        installApi(async request => request.subscribe
            ? { proposal_open_contract: { contract_id: 'snapshot', is_sold: 1, status: 'won', profit: '0.42' } }
            : { error: { code: 'AlreadySubscribed' } });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('snapshot', onSettled, POLL_INTERVAL_MS);
        await jest.advanceTimersByTimeAsync(100);
        expect(onSettled).toHaveBeenCalledWith(0.42, expect.objectContaining({ contract_id: 'snapshot' }));
        expect(onSettled).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it('uses an integer contract_id on the wire for string hedge purchase IDs, as required by Deriv', async () => {
        installApi(async request => {
            if (!request.proposal_open_contract) return {};
            if (!Number.isSafeInteger(request.contract_id)) {
                return { error: { code: 'InputValidationFailed', message: 'contract_id must be an integer' } };
            }
            return { proposal_open_contract: { contract_id: 17071905959, is_sold: 1, status: 'won', profit: '0.42' } };
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('17071905959', onSettled, POLL_INTERVAL_MS);
        await jest.advanceTimersByTimeAsync(100);
        expect(sendMock).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 17071905959, subscribe: 1 });
        expect(onSettled).toHaveBeenCalledWith(0.42, expect.objectContaining({ contract_id: 17071905959 }));
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('rebinds both hedge legs after an external reconnect even when polls return AlreadySubscribed', async () => {
        installApi(async () => ({ error: { code: 'AlreadySubscribed' } }));
        const first = jest.fn();
        const second = jest.fn();
        const subscriptions = [
            subscribeToContractSettlement('external-1', first, POLL_INTERVAL_MS),
            subscribeToContractSettlement('external-2', second, POLL_INTERVAL_MS),
        ];
        swapApi(async () => ({ error: { code: 'AlreadySubscribed' } }));
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);
        push({ proposal_open_contract: { contract_id: 'external-1', is_sold: 1, profit: '0.5' } });
        push({ proposal_open_contract: { contract_id: 'external-2', is_sold: 1, profit: '-0.35' } });
        expect(first).toHaveBeenCalledTimes(1);
        expect(second).toHaveBeenCalledTimes(1);
        expect(initMock).not.toHaveBeenCalled();
        subscriptions.forEach(subscription => subscription.unsubscribe());
    });

    it.each([200, 300, 1500, 5000])('refreshes an expired normal contract immediately with a %i ms poll interval', async pollInterval => {
        installApi(async request => request.subscribe ? {} : {
            proposal_open_contract: { contract_id: 'normal-expiry', is_sold: 1, status: 'won', profit: '0.43' },
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-expiry', onSettled, pollInterval, undefined, undefined, { refreshOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-expiry', is_expired: 1, is_sold: 0 } });
        expect(onSettled).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.objectContaining({ is_sold: 1 }));
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(1);
        subscription.unsubscribe();
    });

    it('leaves the default hedge polling cadence unchanged on expiry', async () => {
        installApi(async request => request.subscribe ? {} : {
            proposal_open_contract: { contract_id: 'hedge-expiry', is_sold: 1, profit: '-0.35' },
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('hedge-expiry', onSettled, 1500);
        push({ proposal_open_contract: { contract_id: 'hedge-expiry', is_expired: 1, is_sold: 0 } });
        await jest.advanceTimersByTimeAsync(1499);
        expect(onSettled).not.toHaveBeenCalled();
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(0);
        await jest.advanceTimersByTimeAsync(1);
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it('coalesces repeated expiry pushes and never treats a pending payout as final', async () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'pending-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        for (let i = 0; i < 10; i += 1) {
            push({ proposal_open_contract: { contract_id: 'pending-expiry', is_expired: 1, is_sold: 0, profit: '0' } });
        }
        await jest.advanceTimersByTimeAsync(0);
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(1);
        expect(onSettled).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'pending-expiry', is_sold: 1, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it('queues one expiry refresh behind an older in-flight read without duplicate reads', async () => {
        let resolvePoll: (response: AnyRecord) => void = () => undefined;
        let reads = 0;
        installApi(request => {
            if (request.subscribe) return Promise.resolve({});
            reads += 1;
            if (reads === 1) return new Promise(resolve => { resolvePoll = resolve; });
            return Promise.resolve({ proposal_open_contract: { contract_id: 'queued-expiry', is_sold: 1, profit: '0.43' } });
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'queued-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(1500);
        push({ proposal_open_contract: { contract_id: 'queued-expiry', is_expired: 1, is_sold: 0 } });
        expect(reads).toBe(1);
        resolvePoll({ proposal_open_contract: { contract_id: 'queued-expiry', is_sold: 0 } });
        await jest.advanceTimersByTimeAsync(0);
        expect(reads).toBe(2);
        expect(onSettled).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it('refreshes an expired initial subscription snapshot without creating a second subscription', async () => {
        installApi(async request => ({ proposal_open_contract: {
            contract_id: 'initial-expiry', is_expired: 1,
            is_sold: request.subscribe ? 0 : 1, profit: request.subscribe ? undefined : '0.43',
        } }));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'initial-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(sendMock.mock.calls.filter(([request]) => request.subscribe)).toHaveLength(1);
        subscription.unsubscribe();
    });

    it('drops a queued expiry refresh after a final push settles the contract', async () => {
        let resolvePoll: (response: AnyRecord) => void = () => undefined;
        installApi(request => request.subscribe ? Promise.resolve({}) : new Promise(resolve => { resolvePoll = resolve; }));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'final-before-read', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(1500);
        push({ proposal_open_contract: { contract_id: 'final-before-read', is_expired: 1, is_sold: 0 } });
        push({ proposal_open_contract: { contract_id: 'final-before-read', is_sold: 1, profit: '0.43' } });
        resolvePoll({ proposal_open_contract: { contract_id: 'final-before-read', is_sold: 0 } });
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(1);
        subscription.unsubscribe();
    });

    it('keeps a healthy owned stream when the expiry refresh returns AlreadySubscribed', async () => {
        installApi(async request => request.subscribe
            ? { subscription: { id: 'expiry-owned' } }
            : { error: { code: 'AlreadySubscribed' } });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'subscribed-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(0);
        push({ proposal_open_contract: { contract_id: 'subscribed-expiry', is_expired: 1 } });
        await jest.advanceTimersByTimeAsync(0);
        expect(initMock).not.toHaveBeenCalled();
        expect(sendMock.mock.calls.filter(([request]) => request.subscribe)).toHaveLength(1);
        expect(sendMock).not.toHaveBeenCalledWith({ forget: 'expiry-owned' });
        push({ proposal_open_contract: { contract_id: 'subscribed-expiry', is_sold: 1, profit: '0.43' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it.each(['throw', 'error'])('recovers through ordinary polling after an expiry refresh %s', async failure => {
        let reads = 0;
        installApi(async request => {
            if (request.subscribe) return {};
            reads += 1;
            if (reads === 1) {
                if (failure === 'throw') throw new Error('read failed');
                return { error: { code: 'TemporaryError' } };
            }
            return { proposal_open_contract: { contract_id: 'failed-expiry', is_sold: 1, profit: '-0.35' } };
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'failed-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'failed-expiry', is_expired: 1 } });
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).not.toHaveBeenCalled();
        expect(reads).toBe(1);
        await jest.advanceTimersByTimeAsync(1500);
        expect(reads).toBe(2);
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('cancels a queued expiry refresh when the watcher unsubscribes', async () => {
        let resolvePoll: (response: AnyRecord) => void = () => undefined;
        installApi(request => request.subscribe ? Promise.resolve({}) : new Promise(resolve => { resolvePoll = resolve; }));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'cancelled-expiry', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(1500);
        push({ proposal_open_contract: { contract_id: 'cancelled-expiry', is_expired: 1 } });
        subscription.unsubscribe();
        resolvePoll({ proposal_open_contract: { contract_id: 'cancelled-expiry', is_sold: 0 } });
        await jest.advanceTimersByTimeAsync(1500);
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(1);
        expect(onSettled).not.toHaveBeenCalled();
    });

    it('keeps timing diagnostics off for existing callers', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        try {
            installApi(async () => ({}));
            const subscription = subscribeToContractSettlement('no-trace', jest.fn());
            push({ proposal_open_contract: { contract_id: 'no-trace', is_sold: 1, profit: '0.43' } });
            expect(info).not.toHaveBeenCalled();
            subscription.unsubscribe();
        } finally { info.mockRestore(); }
    });

    it.each([200, 300, 1500, 5000])('completes opted-in normal trades at reported expiry without waiting for a %i ms poll', async pollInterval => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-completion', onSettled, pollInterval, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: {
            contract_id: 'normal-completion', is_expired: 1, is_sold: 0, status: 'expired', profit: '0.43',
        } });
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.objectContaining({ is_expired: 1, is_sold: 0 }));
        push({ proposal_open_contract: { contract_id: 'normal-completion', is_sold: 1, profit: '0.43' } });
        await jest.advanceTimersByTimeAsync(pollInterval * 2);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(sendMock).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it.each([1, '1', true])('recognizes the explicit expired flag %p for opted-in normal completion', flag => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-expired-flag', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-expired-flag', is_expired: flag, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it.each([undefined, null, '', 'NaN', 'Infinity'])('never invents normal expiry profit from %p', profit => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-missing-profit', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-missing-profit', is_expired: 1, profit } });
        expect(onSettled).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'normal-missing-profit', is_sold: 1, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it.each(['0', '-0.35', '0.43'])('uses the actual normal expiry profit %s including a legitimate zero', profit => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-reported-profit', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-reported-profit', is_expired: 1, profit } });
        expect(onSettled).toHaveBeenCalledWith(Number(profit), expect.any(Object));
        subscription.unsubscribe();
    });

    it('does not complete a normal open contract or accept another contract expiry', () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-open', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-open', is_expired: '0', is_sold: 0, profit: '0.43' } });
        push({ proposal_open_contract: { contract_id: 'other-contract', is_expired: 1, profit: '0.43' } });
        expect(onSettled).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('completes an expired normal initial subscription snapshot with reported profit', async () => {
        installApi(async () => ({ proposal_open_contract: {
            contract_id: 'normal-snapshot', is_expired: 1, is_sold: 0, profit: '0.43',
        } }));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-snapshot', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.any(Object));
        subscription.unsubscribe();
    });

    it('keeps default hedge accounting on final profit even when expiry already reports a finite value', () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('hedge-final-only', onSettled, 1500);
        push({ proposal_open_contract: { contract_id: 'hedge-final-only', is_expired: 1, is_sold: 0, profit: '0.43' } });
        expect(onSettled).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'hedge-final-only', is_sold: 1, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it('keeps reference normal completion single-shot even if a later ledger result differs', () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'normal-single-completion', onSettled, 1500, undefined, undefined, { completeOnExpiry: true },
        );
        push({ proposal_open_contract: { contract_id: 'normal-single-completion', is_expired: 1, is_sold: 0, profit: '0.43' } });
        push({ proposal_open_contract: { contract_id: 'normal-single-completion', is_expired: 1, is_sold: 1, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.objectContaining({ is_sold: 0 }));
        subscription.unsubscribe();
    });

    it('reads the final normal snapshot immediately on a matching sale without booking the notification amount', async () => {
        installApi(async request => request.subscribe ? {} : {
            proposal_open_contract: { contract_id: 12345, is_sold: 1, status: 'won', profit: '0.43' },
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            '12345', onSettled, 1500, undefined, undefined, { refreshOnSale: true },
        );
        push({ msg_type: 'transaction', transaction: { contract_id: 12345, action: 'sell', amount: '999' } });
        expect(onSettled).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.objectContaining({ is_sold: 1 }));
        expect(sendMock.mock.calls.filter(([request]) => !request.subscribe)).toHaveLength(1);
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('coalesces duplicate sale signals and ignores unrelated sales and buys', async () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'sale-match', onSettled, 1500, undefined, undefined, { refreshOnSale: true },
        );
        push({ msg_type: 'transaction', transaction: { contract_id: 'another', action: 'sell' } });
        push({ msg_type: 'transaction', transaction: { contract_id: 'sale-match', action: 'buy' } });
        expect(sendMock).toHaveBeenCalledTimes(1);
        for (let i = 0; i < 10; i += 1) {
            push({ msg_type: 'transaction', transaction: { contract_id: 'sale-match', action: 'sell' } });
        }
        await jest.advanceTimersByTimeAsync(0);
        expect(sendMock.mock.calls.filter(([request]) => !request.subscribe)).toHaveLength(1);
        expect(onSettled).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('refreshes again on sale after an expiry read returned only provisional profit', async () => {
        let reads = 0;
        installApi(async request => request.subscribe ? {} : {
            proposal_open_contract: {
                contract_id: 'expiry-then-sale', is_expired: 1, is_sold: ++reads === 1 ? 0 : 1,
                profit: reads === 1 ? '9.99' : '-0.35',
            },
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'expiry-then-sale', onSettled, 1500, undefined, undefined, { refreshOnExpiry: true, refreshOnSale: true },
        );
        push({ proposal_open_contract: { contract_id: 'expiry-then-sale', is_expired: 1, is_sold: 0, profit: '9.99' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).not.toHaveBeenCalled();
        push({ msg_type: 'transaction', transaction: { contract_id: 'expiry-then-sale', action: 'sell' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(reads).toBe(2);
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it('queues a sale refresh behind an in-flight read and ignores its stale open result', async () => {
        let finishRead: (response: AnyRecord) => void = () => undefined;
        let reads = 0;
        installApi(request => {
            if (request.subscribe) return Promise.resolve({});
            if (++reads === 1) return new Promise(resolve => { finishRead = resolve; });
            return Promise.resolve({ proposal_open_contract: { contract_id: 'queued-sale', is_sold: 1, profit: '0.43' } });
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'queued-sale', onSettled, 1500, undefined, undefined, { refreshOnSale: true },
        );
        await jest.advanceTimersByTimeAsync(1500);
        push({ msg_type: 'transaction', transaction: { contract_id: 'queued-sale', action: 'sell' } });
        expect(reads).toBe(1);
        finishRead({ proposal_open_contract: { contract_id: 'queued-sale', is_sold: 0, profit: '9.99' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(reads).toBe(2);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(0.43, expect.any(Object));
        subscription.unsubscribe();
    });

    it('leaves default hedge behavior unchanged on matching sale notifications', async () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('hedge-sale', onSettled, 1500);
        push({ msg_type: 'transaction', transaction: { contract_id: 'hedge-sale', action: 'sell', amount: '0.78' } });
        await jest.advanceTimersByTimeAsync(1499);
        expect(sendMock).toHaveBeenCalledTimes(1);
        expect(onSettled).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'hedge-sale', is_sold: 1, profit: '0.43' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        subscription.unsubscribe();
    });

    it('does not issue a sale-triggered read from a replaced API listener even after rebinding', async () => {
        installApi(async () => ({}));
        const subscription = subscribeToContractSettlement(
            'old-sale-stream', jest.fn(), 1500, undefined, undefined, { refreshOnSale: true },
        );
        const oldHandlers = [...pushHandlers];
        const oldSend = sendMock;
        swapApi(async () => ({}));
        oldHandlers.forEach(handler => handler({ data: {
            msg_type: 'transaction', transaction: { contract_id: 'old-sale-stream', action: 'sell' },
        } }));
        await jest.advanceTimersByTimeAsync(0);
        expect(sendMock).not.toHaveBeenCalled();
        expect(oldSend).toHaveBeenCalledTimes(1);
        await jest.advanceTimersByTimeAsync(1500);
        const newApiRequests = sendMock.mock.calls.length;
        oldHandlers.forEach(handler => handler({ data: {
            msg_type: 'transaction', transaction: { contract_id: 'old-sale-stream', action: 'sell' },
        } }));
        await jest.advanceTimersByTimeAsync(0);
        expect(sendMock).toHaveBeenCalledTimes(newApiRequests);
        subscription.unsubscribe();
    });

    it.each(['AlreadySubscribed', 'ReadError'])('retains final push delivery after a sale refresh returns %s', async code => {
        installApi(async request => request.subscribe ? {} : { error: { code } });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'sale-error', onSettled, 1500, undefined, undefined, { refreshOnSale: true },
        );
        push({ msg_type: 'transaction', transaction: { contract_id: 'sale-error', action: 'sell' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(onSettled).not.toHaveBeenCalled();
        expect(initMock).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'sale-error', is_sold: 1, profit: '-0.35' } });
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.any(Object));
        subscription.unsubscribe();
    });

    it.each(['final', 'unsubscribe'])('drops a queued sale read after %s', async ending => {
        let finishRead: (response: AnyRecord) => void = () => undefined;
        installApi(request => request.subscribe ? Promise.resolve({}) : new Promise(resolve => { finishRead = resolve; }));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            'sale-ended', onSettled, 1500, undefined, undefined, { refreshOnSale: true },
        );
        await jest.advanceTimersByTimeAsync(1500);
        push({ msg_type: 'transaction', transaction: { contract_id: 'sale-ended', action: 'sell' } });
        if (ending === 'final') {
            push({ proposal_open_contract: { contract_id: 'sale-ended', is_sold: 1, profit: '0.43' } });
        } else subscription.unsubscribe();
        finishRead({ proposal_open_contract: { contract_id: 'sale-ended', is_sold: 0, profit: '9.99' } });
        await jest.advanceTimersByTimeAsync(0);
        expect(sendMock.mock.calls.filter(([request]) => !request.subscribe)).toHaveLength(1);
        expect(onSettled).toHaveBeenCalledTimes(ending === 'final' ? 1 : 0);
        subscription.unsubscribe();
    });

    it('traces expiry and final-result timing without logging sensitive contract data', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        try {
            installApi(async () => ({}));
            const onSettled = jest.fn();
            const subscription = subscribeToContractSettlement(
                'private-contract-id', onSettled, 1500, undefined, undefined, { traceTiming: true },
            );
            push({ proposal_open_contract: {
                contract_id: 'private-contract-id', is_expired: 1, is_sold: 0,
                token: 'private-token', buy_price: '0.35', profit: '0.43',
            } });
            jest.setSystemTime(Date.now() + 700);
            push({ proposal_open_contract: { contract_id: 'private-contract-id', is_expired: 1, is_sold: 1, profit: '0.43' } });
            const messages = info.mock.calls.map(([message]) => String(message));
            expect(messages.some(message => message.includes('"elapsedMs":700'))).toBe(true);
            expect(messages.some(message => message.includes('expired:true;sold:false'))).toBe(true);
            expect(messages.some(message => message.includes('expired:true;sold:true'))).toBe(true);
            expect(messages.some(message => message.includes('consumer-returned'))).toBe(true);
            expect(messages.join(' ')).not.toMatch(/private-contract-id|private-token|0\.35|0\.43/);
            expect(onSettled).toHaveBeenCalledTimes(1);
            subscription.unsubscribe();
        } finally { info.mockRestore(); }
    });

    it('cannot block settlement when the timing logger throws', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => { throw new Error('logger unavailable'); });
        try {
            installApi(async () => ({}));
            const onSettled = jest.fn();
            const subscription = subscribeToContractSettlement(
                'trace-failure', onSettled, 1500, undefined, undefined, { traceTiming: true },
            );
            push({ proposal_open_contract: { contract_id: 'trace-failure', is_sold: 1, profit: '0.43' } });
            expect(onSettled).toHaveBeenCalledTimes(1);
            subscription.unsubscribe();
        } finally { info.mockRestore(); }
    });

    it('observes only matching sell notifications without changing settlement or adding requests', () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        try {
            installApi(async () => ({}));
            const onSettled = jest.fn();
            const subscription = subscribeToContractSettlement(
                'private-sale-contract', onSettled, 1500, undefined, undefined, { traceTiming: true },
            );
            push({ msg_type: 'transaction', transaction: { action: 'buy', contract_id: 'private-sale-contract', amount: '-0.35' } });
            push({ msg_type: 'transaction', transaction: { action: 'sell', contract_id: 'other-contract', amount: '0.78' } });
            expect(info.mock.calls.some(([message]) => String(message).includes('sale-notified'))).toBe(false);
            jest.setSystemTime(Date.now() + 800);
            push({ msg_type: 'transaction', transaction: {
                action: 'sell', contract_id: 'private-sale-contract', amount: '0.78', token: 'private-sale-token',
            } });
            const messages = info.mock.calls.map(([message]) => String(message));
            expect(messages.some(message => message.includes('sale-notified') && message.includes('"elapsedMs":800'))).toBe(true);
            expect(messages.join(' ')).not.toMatch(/private-sale-contract|private-sale-token|0\.78/);
            expect(onSettled).not.toHaveBeenCalled();
            expect(sendMock).toHaveBeenCalledTimes(1);
            expect(sendMock).toHaveBeenCalledWith({ proposal_open_contract: 1, contract_id: 'private-sale-contract', subscribe: 1 });
            subscription.unsubscribe();
        } finally { info.mockRestore(); }
    });

    it('traces repeated AlreadySubscribed reads once so final timing remains observable', async () => {
        const info = jest.spyOn(console, 'info').mockImplementation(() => undefined);
        try {
            installApi(async () => ({ error: { code: 'AlreadySubscribed' } }));
            const onSettled = jest.fn();
            const subscription = subscribeToContractSettlement(
                'bounded-trace', onSettled, 1500, undefined, undefined, { traceTiming: true },
            );
            await jest.advanceTimersByTimeAsync(20_000);
            push({ proposal_open_contract: { contract_id: 'bounded-trace', is_sold: 1, profit: '0.43' } });
            const messages = info.mock.calls.map(([message]) => String(message));
            expect(messages.filter(message => message.includes('read-already-subscribed'))).toHaveLength(1);
            expect(messages.some(message => message.includes('consumer-returned'))).toBe(true);
            expect(onSettled).toHaveBeenCalledTimes(1);
            expect(initMock).not.toHaveBeenCalled();
            subscription.unsubscribe();
        } finally { info.mockRestore(); }
    });

    it('does not fabricate zero profit when expiry precedes the final broker payout', async () => {
        installApi(async () => ({}));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('expiry', onSettled, POLL_INTERVAL_MS);
        push({ proposal_open_contract: { contract_id: 'expiry', is_expired: 1, is_sold: 0, status: 'open' } });
        expect(onSettled).not.toHaveBeenCalled();
        push({ proposal_open_contract: { contract_id: 'expiry', is_expired: 1, is_sold: 1, status: 'won', profit: '0.61' } });
        expect(onSettled).toHaveBeenCalledWith(0.61, expect.any(Object));
        subscription.unsubscribe();
    });

    it('ignores an in-flight stale open response after a newer push settled the contract', async () => {
        let resolvePoll: (response: AnyRecord) => void = () => undefined;
        installApi(request => request.subscribe ? Promise.resolve({}) : new Promise(resolve => { resolvePoll = resolve; }));
        const onSettled = jest.fn();
        const onLiveUpdate = jest.fn();
        const subscription = subscribeToContractSettlement('stale', onSettled, POLL_INTERVAL_MS, onLiveUpdate);
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
        push({ proposal_open_contract: { contract_id: 'stale', is_sold: 1, status: 'lost', profit: '-0.35' } });
        resolvePoll({ proposal_open_contract: { contract_id: 'stale', is_sold: 0, status: 'open' } });
        await jest.advanceTimersByTimeAsync(1);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onLiveUpdate).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('allows only one unanswered poll per leg during a socket hang', async () => {
        installApi(request => request.subscribe ? Promise.resolve({}) : new Promise(() => undefined));
        const subscription = subscribeToContractSettlement('bounded', jest.fn(), POLL_INTERVAL_MS);
        await jest.advanceTimersByTimeAsync(1000);
        expect(sendMock.mock.calls.filter(([request]) => request.proposal_open_contract && !request.subscribe)).toHaveLength(1);
        subscription.unsubscribe();
    });

    it('releases only the subscription it acquired after the leg settles', async () => {
        installApi(async request => request.subscribe
            ? { subscription: { id: 'owned-leg-stream' }, proposal_open_contract: { contract_id: 'owned', is_sold: 0 } }
            : {});
        const subscription = subscribeToContractSettlement('owned', jest.fn(), POLL_INTERVAL_MS);
        await jest.advanceTimersByTimeAsync(1);
        push({ proposal_open_contract: { contract_id: 'owned', is_sold: 1, profit: '-0.35' } });
        expect(sendMock).toHaveBeenCalledWith({ forget: 'owned-leg-stream' });
        subscription.unsubscribe();
        expect(sendMock.mock.calls.filter(([request]) => request.forget)).toHaveLength(1);
    });

    it('does not forget the new stream when the old socket returns a late subscription acknowledgment', async () => {
        let acknowledgeOld: (response: AnyRecord) => void = () => undefined;
        installApi(request => request.subscribe ? new Promise(resolve => { acknowledgeOld = resolve; }) : Promise.resolve({}));
        const oldSend = sendMock;
        const subscription = subscribeToContractSettlement('late', jest.fn(), POLL_INTERVAL_MS);
        swapApi(async request => request.subscribe
            ? { subscription: { id: 'new-stream' }, proposal_open_contract: { contract_id: 'late', is_sold: 0 } }
            : {});
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
        acknowledgeOld({ subscription: { id: 'old-stream' } });
        await jest.advanceTimersByTimeAsync(1);
        expect(oldSend).toHaveBeenCalledWith({ forget: 'old-stream' });
        expect(sendMock).not.toHaveBeenCalledWith({ forget: 'new-stream' });
        subscription.unsubscribe();
        expect(sendMock).toHaveBeenCalledWith({ forget: 'new-stream' });
    });

    it('refreshes its own silent stream when polls only answer AlreadySubscribed, without restarting the shared socket', async () => {
        let snapshots = 0;
        installApi(async request => {
            if (request.subscribe) {
                snapshots += 1;
                return { subscription: { id: `silent-${snapshots}` }, proposal_open_contract: {
                    contract_id: 'silent', is_sold: snapshots > 1 ? 1 : 0,
                    status: snapshots > 1 ? 'won' : 'open', profit: snapshots > 1 ? '0.42' : '0',
                } };
            }
            return request.forget ? {} : { error: { code: 'AlreadySubscribed' } };
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('silent', onSettled, 1000);
        await jest.advanceTimersByTimeAsync(32_000);
        expect(onSettled).toHaveBeenCalledWith(0.42, expect.objectContaining({ contract_id: 'silent' }));
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(sendMock).toHaveBeenCalledWith({ forget: 'silent-1' });
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('reports a settlement that arrives through the real-time push', async () => {
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55011', is_sold: 0, status: 'open' } };
            }
            return {};
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55011', onSettled, 60_000);

        push({
            proposal_open_contract: { contract_id: 55011, is_sold: 1, status: 'won', profit: '0.61' },
        });

        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(0.61, expect.objectContaining({ contract_id: 55011 }));
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('reports a settlement detected by polling alone when the push never comes', async () => {
        let pollReads = 0;
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55012', is_sold: 0, status: 'open' } };
            }
            if (request.proposal_open_contract) {
                pollReads += 1;
                if (pollReads < 3) {
                    return { proposal_open_contract: { contract_id: '55012', is_sold: 0, status: 'open' } };
                }
                return { proposal_open_contract: { contract_id: '55012', is_sold: 1, status: 'lost', profit: '-0.35' } };
            }
            return {};
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55012', onSettled, POLL_INTERVAL_MS);

        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 6);

        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(-0.35, expect.objectContaining({ contract_id: '55012' }));
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('treats AlreadySubscribed poll answers as healthy reads — no revival, push still settles', async () => {
        // The broker's answer when the contract already has a live push
        // subscription: a REAL response proving the transport is alive.
        // Counting it as a failed read sent the poller into an endless
        // revive-the-healthy-socket loop that tore down the shared
        // connection while the settlement waited on the healthy push.
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55099', is_sold: 0, status: 'open' } };
            }
            if (request.proposal_open_contract) {
                return {
                    error: { code: 'AlreadySubscribed', message: 'You are already subscribed to proposal_open_contract.' },
                    msg_type: 'proposal_open_contract',
                };
            }
            return {};
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55099', onSettled, POLL_INTERVAL_MS);

        // Far past the 3-failure revival threshold, with the revival rate
        // limit long elapsed — the poller must never count
        // AlreadySubscribed as a failed read.
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 12);
        expect(initMock).not.toHaveBeenCalled();

        push({ proposal_open_contract: { contract_id: 55099, is_sold: 1, status: 'won', profit: '0.61' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(0.61, expect.objectContaining({ contract_id: 55099 }));
        subscription.unsubscribe();
    });

    it('revives the connection after a streak of thrown reads and still settles', async () => {
        let pollReads = 0;
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55013', is_sold: 0, status: 'open' } };
            }
            if (request.proposal_open_contract) {
                pollReads += 1;
                if (pollReads <= 3) {
                    // Dead transport — every read throws until the revival
                    // replaces the socket.
                    throw new Error('WebSocket is closed before the connection is established.');
                }
                return { proposal_open_contract: { contract_id: '55013', is_sold: 1, status: 'won', profit: '0.42' } };
            }
            return {};
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55013', onSettled, POLL_INTERVAL_MS);

        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);

        expect(initMock).toHaveBeenCalledWith(true);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(0.42, expect.objectContaining({ contract_id: '55013' }));
        subscription.unsubscribe();
    });

    it('counts API-error responses as failed reads and revives the same way', async () => {
        let pollReads = 0;
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55014', is_sold: 0, status: 'open' } };
            }
            if (request.proposal_open_contract) {
                pollReads += 1;
                if (pollReads <= 3) {
                    // A live socket that answers with an API error (for
                    // example an unauthorized reconnect) is just as dead
                    // for settlement purposes.
                    return { error: { code: 'AuthorizationRequired', message: 'Please log in' } };
                }
                return { proposal_open_contract: { contract_id: '55014', is_sold: 1, status: 'lost', profit: '-0.7' } };
            }
            return {};
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55014', onSettled, POLL_INTERVAL_MS);

        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);

        expect(initMock).toHaveBeenCalledWith(true);
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(-0.7, expect.objectContaining({ contract_id: '55014' }));
        subscription.unsubscribe();
    });

    it('never fabricates a settlement while the transport stays broken', async () => {
        installApi(async () => {
            throw new Error('network unreachable');
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55015', onSettled, POLL_INTERVAL_MS);

        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 12);

        expect(onSettled).not.toHaveBeenCalled();
        expect(initMock).toHaveBeenCalledWith(true);
        subscription.unsubscribe();
    });

    it('rate-limits the revival so a long outage cannot storm the connection', async () => {
        installApi(async () => {
            throw new Error('network unreachable');
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55016', onSettled, POLL_INTERVAL_MS);

        // Two seconds of continuous failures at a 25 ms cadence: the
        // revival clock (5 s minimum between revivals) must fire at most
        // once in this window.
        await jest.advanceTimersByTimeAsync(2_000);

        expect(onSettled).not.toHaveBeenCalled();
        expect(initMock.mock.calls.length).toBeLessThanOrEqual(1);
        subscription.unsubscribe();
    });

    it('stops polling and never settles after unsubscribe', async () => {
        let pollReads = 0;
        installApi(async request => {
            if (request.proposal_open_contract && !request.subscribe) {
                pollReads += 1;
            }
            return { proposal_open_contract: { contract_id: '55017', is_sold: 0, status: 'open' } };
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55017', onSettled, POLL_INTERVAL_MS);
        subscription.unsubscribe();

        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 8);

        expect(onSettled).not.toHaveBeenCalled();
        expect(pollReads).toBe(0);
    });

    it('revives the connection when a zombie socket hangs every read forever, then re-binds push and re-sends the subscription on the fresh socket', async () => {
        // Worst transport state: the socket claims to be alive but no read
        // ever answers — no throw, no error payload, nothing to count.
        // Only the hard read timeout can prove it broken.
        installApi(() => new Promise<AnyRecord>(() => undefined));
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement('55018', onSettled, POLL_INTERVAL_MS);

        // Three hung reads at 8 s each prove the transport broken and force
        // the revival; the revival replaces the socket with a healthy one.
        initMock.mockImplementation(async () => {
            swapApi(async request => {
                if (request.proposal_open_contract) {
                    return { proposal_open_contract: { contract_id: '55018', is_sold: 0, status: 'open' } };
                }
                return {};
            });
        });
        await jest.advanceTimersByTimeAsync(26_000);

        expect(initMock).toHaveBeenCalledWith(true);
        expect(onSettled).not.toHaveBeenCalled();

        // Post-revival re-attach: the subscription request must be re-sent
        // on the fresh socket so the real-time push can come back.
        await jest.advanceTimersByTimeAsync(2_100);
        expect(sendMock).toHaveBeenCalledWith(
            expect.objectContaining({ proposal_open_contract: 1, contract_id: 55018, subscribe: 1 }),
        );

        // The re-bound push stream delivers the settlement.
        push({ proposal_open_contract: { contract_id: '55018', is_sold: 1, status: 'won', profit: '1.04' } });
        expect(onSettled).toHaveBeenCalledTimes(1);
        expect(onSettled).toHaveBeenCalledWith(1.04, expect.objectContaining({ contract_id: '55018' }));
        subscription.unsubscribe();
    });

    it('never disturbs a healthy read stream when the backstop window opens', async () => {
        installApi(async request => {
            if (request.proposal_open_contract) {
                return { proposal_open_contract: { contract_id: '55019', is_sold: 0, status: 'open' } };
            }
            return {};
        });
        const onSettled = jest.fn();
        // Expected settle time long past: the backstop is active from the
        // first tick. Reads stay healthy, so no revival may ever fire.
        const subscription = subscribeToContractSettlement(
            '55019',
            onSettled,
            POLL_INTERVAL_MS,
            undefined,
            fakeClockBase / 1000 - 3_600,
        );

        await jest.advanceTimersByTimeAsync(2_000);

        expect(onSettled).not.toHaveBeenCalled();
        expect(initMock).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('escalates immediately on a failing read once the contract is past its expected settle time', async () => {
        installApi(async () => {
            throw new Error('WebSocket is closed before the connection is established.');
        });
        const onSettled = jest.fn();
        const subscription = subscribeToContractSettlement(
            '55020',
            onSettled,
            POLL_INTERVAL_MS,
            undefined,
            fakeClockBase / 1000 - 3_600,
        );

        // A single failed read is already revival-worthy under the backstop.
        await jest.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2);

        expect(initMock).toHaveBeenCalledWith(true);
        expect(onSettled).not.toHaveBeenCalled();
        subscription.unsubscribe();
    });

    it('a consumer exception in one settlement callback can never silence the other legs', async () => {
        installApi(async request => {
            if (request.proposal_open_contract && request.subscribe) {
                return { proposal_open_contract: { contract_id: '55021', is_sold: 0, status: 'open' } };
            }
            return {};
        });
        const crashingOnSettled = jest.fn(() => {
            throw new Error('consumer bug');
        });
        const healthyOnSettled = jest.fn();
        const crashing = subscribeToContractSettlement('55021', crashingOnSettled, POLL_INTERVAL_MS);
        const healthy = subscribeToContractSettlement('55022', healthyOnSettled, POLL_INTERVAL_MS);

        expect(() =>
            push({ proposal_open_contract: { contract_id: '55021', is_sold: 1, status: 'won', profit: '0.5' } }),
        ).not.toThrow();
        push({ proposal_open_contract: { contract_id: 55022, is_sold: 1, status: 'lost', profit: '-0.25' } });

        expect(crashingOnSettled).toHaveBeenCalledTimes(1);
        expect(healthyOnSettled).toHaveBeenCalledTimes(1);
        expect(healthyOnSettled).toHaveBeenCalledWith(-0.25, expect.objectContaining({ contract_id: 55022 }));
        crashing.unsubscribe();
        healthy.unsubscribe();
    });
});

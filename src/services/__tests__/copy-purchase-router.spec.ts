import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { createCopyPurchaseRouter } from '../copy-purchase-router';

const params = { amount: 1, basis: 'stake', symbol: 'R_100' };
const reply = (data: unknown, ok = true) => Promise.resolve({ ok, json: async () => data } as Response);
const settle = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
};

describe('shared purchase transport routing', () => {
    it('allows each normal hedge leg once after definite copy validation rejection without latching an uncertain purchase', async () => {
        global.fetch = jest.fn((_url, options) => JSON.parse(String(options?.body)).action === 'shared_status'
            ? reply({ sharing_enabled: true, execution_token_registered: true })
            : reply({ shared_purchase_required: false, purchase_not_sent: true, fallback_allowed: true,
                copy_skipped_reason: 'copy_account_validation_rejected' }));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        const normalBuy = jest.fn(async (_parameters: typeof params) => ({ contract_id: 123 }));
        await Promise.all([params, { ...params, contract_type: 'DIGITODD' }].map(async leg => {
            if (await route(leg) === null) await normalBuy(leg);
        }));
        expect(normalBuy).toHaveBeenCalledTimes(2);
        expect(fetch).toHaveBeenCalledTimes(3);
        // Fresh-quote recovery and following normal trades do not re-enter
        // the known-rejected copy path and age another quote immediately.
        expect(await route(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(3);
    });
    it('checks copy execution again after bounded rejection backoff without replaying an old purchase', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(100_000);
        global.fetch = jest.fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ shared_purchase_required: false, purchase_not_sent: true,
                fallback_allowed: true, copy_skipped_reason: 'copy_account_validation_rejected' }))
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        try {
            const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
            expect(await route(params)).toBeNull();
            expect(await route(params)).toBeNull();
            expect(fetch).toHaveBeenCalledTimes(2);
            now.mockReturnValue(116_000);
            expect(await route(params)).toMatchObject({ buy: { contract_id: 111 } });
            const requests = (fetch as jest.Mock).mock.calls.map(([, options]) => JSON.parse(options.body));
            expect(requests[1].source_transaction_id).not.toBe(requests[3].source_transaction_id);
        } finally { now.mockRestore(); }
    });
    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        localStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1'), 'true');
    });
    it('prewarms sharing-off state and adds no request in front of an ordinary purchase', async () => {
        global.fetch = jest.fn(() => reply({ sharing_enabled: false }));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        await settle();
        expect(await route(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('keeps repeated ordinary purchases independent of the copy service after prewarm', async () => {
        global.fetch = jest.fn(() => reply({ sharing_enabled: false }));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        await settle();
        for (let i = 0; i < 100; i++) expect(await route(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('uses in-memory sharing state if browser storage is unavailable', async () => {
        const spy = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('storage blocked');
        });
        global.fetch = jest
            .fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        try {
            const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
            await settle();
            expect(await route(params)).toMatchObject({
                buy: { contract_id: 111 },
            });
        } finally {
            spy.mockRestore();
        }
    });
    it('does not make ordinary trading depend on an unavailable copy service', async () => {
        localStorage.clear();
        global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
        expect(await createCopyPurchaseRouter('auth', 'VRTC1')!(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('recovers optional sharing after a status outage without blocking normal buys during the outage', async () => {
        const now = jest.spyOn(Date, 'now').mockReturnValue(100_000);
        global.fetch = jest.fn()
            .mockRejectedValueOnce(new Error('offline'))
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        try {
            const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
            expect(await route(params)).toBeNull();
            now.mockReturnValue(116_000);
            expect(await route(params)).toMatchObject({ buy: { contract_id: 111 } });
            expect(fetch).toHaveBeenCalledTimes(3);
        } finally { now.mockRestore(); }
    });
    it('keeps ordinary trading available when optional sharing status cannot be verified before buying', async () => {
        global.fetch = jest.fn().mockRejectedValue(new Error('offline'));
        expect(await createCopyPurchaseRouter('auth', 'VRTC1')!(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('times out an uncertain purchase without retrying or returning ordinary fallback', async () => {
        jest.useFakeTimers();
        global.fetch = jest
            .fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(
                (_url, options) =>
                    new Promise((_resolve, reject) => {
                        options.signal.addEventListener('abort', () =>
                            reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
                        );
                    })
            );
        try {
            const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
            await settle();
            const pending = route(params);
            const assertion = expect(pending).rejects.toThrow('do not repeat this purchase');
            await jest.advanceTimersByTimeAsync(12000);
            await assertion;
            expect(fetch).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });
    it('routes the trader once and marks old copy hooks as suppressed', async () => {
        global.fetch = jest
            .fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        const route = createCopyPurchaseRouter('account-auth', 'VRTC1')!;
        expect(await route(params)).toMatchObject({ copy_shared: true, buy: { contract_id: 111 } });
        expect(fetch).toHaveBeenCalledTimes(2);
        const request = (fetch as jest.Mock).mock.calls[1][1];
        expect(request.headers.Authorization).toBe('Bearer account-auth');
        expect(JSON.parse(request.body)).toMatchObject({
            action: 'shared_purchase',
            loginid: 'VRTC1',
            contract_parameters: params,
        });
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'))).toBe('true');
    });
    it('does not retry or authorize an independent fallback after an uncertain reply', async () => {
        global.fetch = jest
            .fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockRejectedValueOnce(new Error('network dropped'));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        await expect(route(params)).rejects.toThrow('confirmation is uncertain');
        await expect(route(params)).rejects.toThrow('confirmation is uncertain');
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('keeps the original proposal-ID buy available when copy parameters are missing', async () => {
        global.fetch = jest.fn(() => reply({ sharing_enabled: true, execution_token_registered: true }));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        expect(await route(undefined)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
    });
    it('accepts an explicit sharing-disabled response as safe fallback', async () => {
        global.fetch = jest
            .fn()
            .mockImplementationOnce(() => reply({ sharing_enabled: true, execution_token_registered: true }))
            .mockImplementationOnce(() => reply({ sharing_enabled: false, fallback_allowed: true }));
        expect(await createCopyPurchaseRouter('auth', 'VRTC1')!(params)).toBeNull();
        expect(localStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1'))).toBe('false');
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'))).toBe('true');
    });
    it('does not overwrite a user enabling sharing while a status response is in flight', async () => {
        localStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1'), 'false');
        let resolve!: (value: Response) => void;
        global.fetch = jest.fn(
            () =>
                new Promise<Response>(done => {
                    resolve = done;
                })
        );
        createCopyPurchaseRouter('auth', 'VRTC1');
        localStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1'), 'true');
        resolve({ ok: true, json: async () => ({ sharing_enabled: false }) } as Response);
        await settle();
        expect(localStorage.getItem(premiumDerivKey('copy_trading_sharing:VRTC1'))).toBe('true');
    });
    it('does not change an existing provider purchase path before secure trader PAT registration', async () => {
        global.fetch = jest.fn(() => reply({ sharing_enabled: true, execution_token_registered: false }));
        expect(await createCopyPurchaseRouter('auth', 'VRTC1')!(params)).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'))).toBe('false');
    });
    it('waits for activation verification before a stale sharing provider buys independently', async () => {
        localStorage.setItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'), 'false');
        let resolve!: (value: Response) => void;
        global.fetch = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<Response>(done => {
                        resolve = done;
                    })
            )
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        const route = createCopyPurchaseRouter('auth', 'VRTC1')!;
        const pending = route(params);
        resolve({
            ok: true,
            json: async () => ({ sharing_enabled: true, execution_token_registered: true }),
        } as Response);
        expect(await pending).toMatchObject({ buy: { contract_id: 111 } });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('waits for startup verification of an already-registered trader in a fresh browser', async () => {
        localStorage.clear();
        let resolve!: (value: Response) => void;
        global.fetch = jest
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<Response>(done => {
                        resolve = done;
                    })
            )
            .mockImplementationOnce(() => reply({ copy_shared: true, buy: { contract_id: 111 } }));
        const pending = createCopyPurchaseRouter('auth', 'VRTC1')!(params);
        resolve({
            ok: true,
            json: async () => ({ sharing_enabled: true, execution_token_registered: true }),
        } as Response);
        expect(await pending).toMatchObject({ buy: { contract_id: 111 } });
        expect(fetch).toHaveBeenCalledTimes(2);
    });
    it('does not wait for copy-service availability when ordinary routing is already known', async () => {
        localStorage.setItem(premiumDerivKey('copy_trading_sharing:VRTC1'), 'false');
        localStorage.setItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'), 'false');
        let resolve!: (value: Response) => void;
        global.fetch = jest.fn(
            () =>
                new Promise<Response>(done => {
                    resolve = done;
                })
        );
        expect(await createCopyPurchaseRouter('auth', 'VRTC1')!(params)).toBeNull();
        resolve({
            ok: true,
            json: async () => ({ sharing_enabled: false, execution_token_registered: false }),
        } as Response);
        await settle();
    });
    it('keeps reverse-order prewarm replies isolated to their own accounts', async () => {
        const replies: Record<string, (value: Response) => void> = {};
        global.fetch = jest.fn(
            (_url, options) =>
                new Promise<Response>(done => {
                    replies[JSON.parse(String(options?.body)).loginid] = done;
                })
        );
        createCopyPurchaseRouter('auth-one', 'VRTC1');
        createCopyPurchaseRouter('auth-two', 'VRTC2');
        replies.VRTC2({
            ok: true,
            json: async () => ({ sharing_enabled: false, execution_token_registered: false }),
        } as Response);
        replies.VRTC1({
            ok: true,
            json: async () => ({ sharing_enabled: true, execution_token_registered: true }),
        } as Response);
        await settle();
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC1'))).toBe('true');
        expect(localStorage.getItem(premiumDerivKey('copy_trading_purchase_route:VRTC2'))).toBe('false');
        expect((fetch as jest.Mock).mock.calls[0][1].headers.Authorization).toBe('Bearer auth-one');
        expect((fetch as jest.Mock).mock.calls[1][1].headers.Authorization).toBe('Bearer auth-two');
    });
});

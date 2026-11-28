jest.mock('../appId', () => ({
    generateDerivApiInstance: jest.fn(),
}));

import { generateDerivApiInstance } from '../appId';
import { PriceDisplayAPI } from '../price-display-api';

const createApi = () => {
    const listeners = new Map();
    const connection = {
        readyState: 1,
        addEventListener: jest.fn((event, listener) => listeners.set(event, listener)),
        removeEventListener: jest.fn((event, listener) => {
            if (listeners.get(event) === listener) listeners.delete(event);
        }),
    };

    return {
        api: {
            connection,
            disconnect: jest.fn(() => listeners.get('close')?.()),
            send: jest.fn(() => Promise.resolve({ time: 1 })),
        },
        connection,
        listeners,
    };
};

describe('Price display API reconnect lifecycle', () => {
    afterEach(() => {
        jest.clearAllTimers();
        jest.useRealTimers();
    });

    it('removes the exact close listener before disconnecting and reconnects once', async () => {
        jest.useFakeTimers();
        const first = createApi();
        const second = createApi();
        generateDerivApiInstance.mockResolvedValueOnce(first.api).mockResolvedValueOnce(second.api);
        const service = new PriceDisplayAPI();
        const onReconnect = jest.fn();
        service.subscribeReconnect(onReconnect);

        await service.init();
        const closeListener = first.connection.addEventListener.mock.calls[0][1];
        await service.init(true);

        expect(first.connection.removeEventListener).toHaveBeenCalledWith('close', closeListener);
        expect(first.connection.removeEventListener.mock.invocationCallOrder[0]).toBeLessThan(
            first.api.disconnect.mock.invocationCallOrder[0]
        );
        expect(generateDerivApiInstance).toHaveBeenCalledTimes(2);
        expect(onReconnect).toHaveBeenCalledTimes(1);
        expect(service.api).toBe(second.api);
    });

    it('serializes simultaneous initialization attempts', async () => {
        jest.useFakeTimers();
        const connection = createApi();
        let resolveApi;
        generateDerivApiInstance.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    resolveApi = resolve;
                })
        );
        const service = new PriceDisplayAPI();

        const firstInit = service.init();
        const secondInit = service.init();
        resolveApi(connection.api);

        await expect(firstInit).resolves.toBe(connection.api);
        await expect(secondInit).resolves.toBe(connection.api);
        expect(generateDerivApiInstance).toHaveBeenCalledTimes(1);
    });
});

jest.mock('@/components/shared', () => ({
    getFormattedText: (balance, currency) => `${balance} ${currency}`,
}));

jest.mock('../../../../scratch/dbot-store', () => ({
    __esModule: true,
    default: {
        instance: {
            client: {
                balance: 100,
                currency: 'USD',
                loginid: 'VRTC1',
            },
        },
    },
}));

jest.mock('../../../api/api-base', () => ({
    api_base: {
        api: null,
        pushSubscription: jest.fn(),
    },
}));

jest.mock('../../utils/broadcast', () => ({ info: jest.fn() }));

import Balance from '../Balance';

describe('Default Bot runtime balance', () => {
    const createEngine = () => {
        const Engine = Balance(class {});
        const engine = new Engine();
        engine.accountInfo = { currency: 'USD', loginid: 'VRTC1' };
        return engine;
    };

    it('uses the latest live balance for percentage stake calculations', () => {
        const engine = createEngine();

        engine.setLatestRuntimeBalance(87.43, 'USD', 'VRTC1');

        expect(engine.getBalance('NUM')).toBe(87.43);
        expect(engine.getBalance('STR')).toBe('87.43 USD');
    });

    it('does not carry a live balance into another account', () => {
        const engine = createEngine();
        engine.setLatestRuntimeBalance(87.43, 'USD', 'VRTC1');
        engine.accountInfo = { currency: 'USD', loginid: 'VRTC2' };

        expect(engine.getBalance('NUM')).toBe(100);
    });
});

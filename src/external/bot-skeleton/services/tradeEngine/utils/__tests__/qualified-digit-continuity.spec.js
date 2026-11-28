jest.mock('../../../api/api-base', () => ({ api_base: {} }));
jest.mock('../../../api/appId', () => ({
    V2GetActiveClientId: jest.fn(),
    V2GetActiveToken: jest.fn(),
}));
jest.mock('../advanced-market-scanner', () => ({
    getAdvancedMarketGroupSymbols: jest.fn(async () => [{ symbol: 'A' }, { symbol: 'B' }]),
}));
jest.mock('../bollinger-strategy', () => ({}));
jest.mock('../helpers', () => ({}));

import { api_base } from '../../../api/api-base';
import { V2GetActiveClientId, V2GetActiveToken } from '../../../api/appId';
import getBotInterface from '../../Interface/BotInterface';

it('continues the same accepted cycle after credentials refresh but blocks a changed account', async () => {
    jest.useFakeTimers();
    V2GetActiveClientId.mockReturnValue('DEMO-A');
    V2GetActiveToken.mockReturnValue('previous');
    const listeners = new Set();
    Object.assign(api_base, {
        token: 'previous',
        account_info: { loginid: 'DEMO-A' },
        api: {
            connection: Object.assign(new EventTarget(), { readyState: 1 }),
            onMessage: () => ({ subscribe: callback => {
                listeners.add(callback);
                return { unsubscribe: () => listeners.delete(callback) };
            } }),
            send: jest.fn(async ({ ticks_history }) => ({
                echo_req: { ticks_history },
                subscription: { id: ticks_history },
                pip_size: 0,
                history: {
                    times: Array.from({ length: 1000 }, (_, index) => index + 1),
                    prices: [...Array(995).fill(100), 105, 105, 105, 107, 108],
                },
            })),
            forget: jest.fn(async () => null),
        },
    });
    let sessionId = 1;
    const engine = {
        getRuntimeSessionId: () => sessionId,
        isRuntimeMonitorStopped: () => false,
        checkLimits: jest.fn(),
        getManagedStake: () => 1,
        tradeOptions: { symbol: 'A' },
        purchaseDigitOverUnder: jest.fn(async () => ({ status: 'success' })),
    };
    const bot = getBotInterface(engine);
    const cycle = { symbol: 'A', side: 'under', normalTrades: 1 };

    try {
        expect(await bot.startQualifiedDigitMonitor({ ticksToAnalyze: 5, threshold: 30 }, ['A', 'B'])).toBe(true);
        await jest.advanceTimersByTimeAsync(0);
        await expect(bot.purchaseQualifiedDigit(cycle, null)).rejects.toThrow('requires a confirmed trade');
        expect(engine.purchaseDigitOverUnder).not.toHaveBeenCalled();
        const push = (digit, epoch) => {
            for (const listener of listeners) listener({ data: {
                msg_type: 'tick', subscription: { id: 'A' },
                tick: { symbol: 'A', epoch, quote: 100 + digit, pip_size: 0 },
            } });
        };
        push(6, 1001);
        push(4, 1002);
        const staleSignal = JSON.parse(await bot.nextQualifiedDigitSignal());
        expect(staleSignal).toMatchObject({ symbol: 'A', side: 'under' });
        push(5, 1003);
        expect(await bot.purchaseQualifiedDigit(cycle, staleSignal)).toBe(false);
        expect(engine.purchaseDigitOverUnder).not.toHaveBeenCalled();

        push(5, 1004);
        push(5, 1005);
        push(5, 1006);
        push(7, 1007);
        push(8, 1008);
        push(6, 1009);
        push(4, 1010);
        const signal = JSON.parse(await bot.nextQualifiedDigitSignal());
        expect(signal).toMatchObject({ symbol: 'A', side: 'under' });
        expect(await bot.purchaseQualifiedDigit(cycle, signal)).toBe(true);
        expect(engine.purchaseDigitOverUnder).toHaveBeenCalledTimes(1);
        engine.purchaseDigitOverUnder.mockClear();
        sessionId++;
        V2GetActiveClientId.mockReturnValue(null);
        V2GetActiveToken.mockReturnValue('renewed');
        expect(bot.isQualifiedDigitMonitorCurrent()).toBe(true);

        const pending = bot.purchaseQualifiedDigit(cycle, null);
        await jest.advanceTimersByTimeAsync(250);
        await expect(pending).resolves.toBe(false);
        expect(engine.purchaseDigitOverUnder).not.toHaveBeenCalled();

        V2GetActiveClientId.mockReturnValue('DEMO-A');
        api_base.token = 'renewed';
        expect(await bot.purchaseQualifiedDigit(cycle, null)).toBe(true);
        expect(engine.purchaseDigitOverUnder).toHaveBeenCalledTimes(1);
        expect(engine.purchaseDigitOverUnder).toHaveBeenCalledWith({
            contractType: 'DIGITUNDER', barrier: 6, stake: 1,
        });

        V2GetActiveClientId.mockReturnValue('DEMO-B');
        await expect(bot.purchaseQualifiedDigit(cycle, null)).rejects.toThrow('Over/Under trading ended because the account or bot run changed');
        expect(engine.purchaseDigitOverUnder).toHaveBeenCalledTimes(1);
    } finally {
        engine.qualifiedDigitRuntime?.stop();
        jest.useRealTimers();
    }
});

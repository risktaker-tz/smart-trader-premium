import { api_base } from '../../services/api/api-base';
import Interpreter from '../../services/tradeEngine/utils/interpreter';
import dbot from '../dbot';

jest.mock('@deriv/js-interpreter/lib/js-interpreter.js', () =>
    jest.fn(() => ({ run: () => false, pseudoToNative: value => value }))
);
jest.mock('@/components/shared', () => ({}));
jest.mock('../../services/api/api-base', () => ({ api_base: { setIsRunning: jest.fn() } }));
jest.mock('../../services/api/api-helpers', () => ({}));
jest.mock('../../services/tradeEngine/utils/cliTools', () => ({
    createScope: () => ({ observer: { register: jest.fn() }, stopped: false }),
}));
jest.mock('../../services/tradeEngine/Interface', () => () => ({
    tradeEngine: {
        checkTicksPromiseExists: jest.fn(),
        getCachedLastTickRaw: jest.fn(),
    },
}));
jest.mock('../../utils', () => ({ observer: { emit: jest.fn() } }));
jest.mock('../../utils/local-storage', () => ({}));
jest.mock('../../utils/workspace-selection', () => ({}));
jest.mock('../../utils/strategy-confirmation-migration', () => ({}));
jest.mock('../xml/main.xml', () => '');
jest.mock('../accumulators-proposal-handler', () => ({}));
jest.mock('../blockly', () => ({}));
jest.mock('../dbot-store', () => ({}));
jest.mock('../utils', () => ({}));

describe('Bot Builder Run with a prepared market feed', () => {
    let prepared;

    beforeEach(() => {
        Object.assign(api_base, {
            api: { connection: { readyState: 1 } },
            is_authorized: true,
            account_id: 'demo-account',
            token: 'test-token',
            is_stopping: false,
        });
        prepared = Interpreter();
        const { tradeEngine } = prepared.bot;
        tradeEngine.symbol = 'R_10';
        tradeEngine.checkTicksPromiseExists.mockReturnValue(true);
        tradeEngine.getCachedLastTickRaw.mockReturnValue({ epoch: Math.floor(Date.now() / 1000), quote: 100 });
        dbot.interpreter = prepared;
        dbot.symbol = 'R_10';
        jest.spyOn(dbot, 'generateCode').mockReturnValue('');
    });

    afterEach(() => {
        jest.restoreAllMocks();
        dbot.interpreter = null;
        dbot.is_bot_running = false;
    });

    it('starts immediately with the prepared feed for the current market and account', () => {
        const run = jest.spyOn(prepared, 'run');
        dbot.runBot();
        expect(dbot.interpreter).toBe(prepared);
        expect(run).toHaveBeenCalledTimes(1);
        expect(prepared.canReuseForRun('R_10')).toBe(false);
    });

    it.each([
        ['a different account', () => { api_base.account_id = 'different-demo-account'; }],
        ['a different authorization', () => { api_base.token = 'different-test-token'; }],
        ['a replacement API client', () => { api_base.api = { connection: { readyState: 1 } }; }],
        ['a replacement connection', () => { api_base.api.connection = { readyState: 1 }; }],
        ['an unauthorized session', () => { api_base.is_authorized = false; }],
        ['a closed connection', () => { api_base.api.connection.readyState = 3; }],
        ['a different market', () => { dbot.symbol = 'R_25'; }],
        ['a cold market', engine => { engine.getCachedLastTickRaw.mockReturnValue(null); }],
        ['a stale tick', engine => {
            engine.getCachedLastTickRaw.mockReturnValue({ epoch: Math.floor(Date.now() / 1000) - 15, quote: 100 });
        }],
    ])('starts a fresh interpreter for %s', (_reason, change) => {
        change(prepared.bot.tradeEngine);
        dbot.runBot();
        expect(dbot.interpreter).not.toBe(prepared);
    });
});

import { observer } from '@/external/bot-skeleton/utils/observer';
import { createHedgeContractPublisher } from '../hedge-contract-events';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { subscribeToContractSettlement } from '../digit-trading-engine';

jest.mock('@/external/bot-skeleton/services/api/api-base', () => ({ api_base: {} }));

describe('purchased hedge leg presentation lifetime', () => {
    afterEach(() => observer.unregisterAll('bot.contract'));

    it('settles both drawer cards after Stop removed their listeners, without duplicate deliveries', () => {
        const cards = new Map<string, string>();
        const summary = jest.fn(contract => cards.set(String(contract.contract_id), contract.status));
        const transactions = jest.fn();
        const otherSubscriber = jest.fn();
        observer.register('bot.contract', otherSubscriber);
        const publish = createHedgeContractPublisher([summary, transactions], 'VRTC1');
        publish({ contract_id: 'even', status: 'open' });
        publish({ contract_id: 'odd', status: 'open' });
        observer.unregister('bot.contract', summary);
        observer.unregister('bot.contract', transactions);
        publish({ contract_id: 'even', status: 'won', is_sold: 1, profit: 0.32 });
        publish({ contract_id: 'odd', status: 'lost', is_sold: 1, profit: -0.35 });
        expect([...cards.values()]).toEqual(['won', 'lost']);
        expect(summary).toHaveBeenCalledTimes(4);
        expect(transactions).toHaveBeenCalledTimes(4);
        expect(otherSubscriber).toHaveBeenCalledTimes(4);
    });

    it('keeps late settlements on the purchasing account after the active account changes', () => {
        const summary = jest.fn();
        const transactions = jest.fn();
        const publish = createHedgeContractPublisher([summary, transactions], 'VRTC1', () => 'CR2');
        publish({ contract_id: 'old-leg', accountID: 'CR2', status: 'won', is_sold: 1, profit: 0.32 });
        expect(transactions).toHaveBeenCalledWith(expect.objectContaining({ accountID: 'VRTC1' }));
        expect(summary).not.toHaveBeenCalled();
    });

    it.each([
        ['Rise / Fall', 'CALL', 'PUT'],
        ['Over / Under', 'DIGITOVER', 'DIGITUNDER'],
        ['Even / Odd', 'DIGITEVEN', 'DIGITODD'],
        ['High / Low Tick', 'TICKHIGH', 'TICKLOW'],
        ['Strategy Builder hedge', 'DIGITMATCH', 'DIGITDIFF'],
    ])('%s keeps both real outcomes visible after its UI listeners are detached', (_family, first, second) => {
        const handlers = new Set<(message: unknown) => void>();
        (api_base as any).api = {
            send: jest.fn(async () => ({})),
            onMessage: () => ({ subscribe: (handler: (message: unknown) => void) => {
                handlers.add(handler);
                return { unsubscribe: () => handlers.delete(handler) };
            } }),
        };
        const cards = new Map<string, Record<string, any>>();
        const summary = jest.fn(contract => cards.set(String(contract.contract_id), contract));
        const transactions = jest.fn();
        const publish = createHedgeContractPublisher([summary, transactions], 'VRTC1');
        const subscriptions = [first, second].map(type => {
            publish({ contract_id: type, status: 'open' });
            return subscribeToContractSettlement(type, (profit, contract) => {
                publish({ ...contract, is_sold: 1, profit });
            }, 60_000, contract => publish(contract));
        });
        observer.unregister('bot.contract', summary);
        observer.unregister('bot.contract', transactions);
        [first, second].forEach((type, index) => {
            const message = { data: { proposal_open_contract: {
                contract_id: type, contract_type: type, is_sold: 1,
                status: index === 0 ? 'won' : 'lost', profit: index === 0 ? '0.32' : '-0.35',
            } } };
            [...handlers].forEach(handler => handler(message));
        });
        expect([...cards.values()].map(contract => contract.status)).toEqual(['won', 'lost']);
        expect([...cards.values()].map(contract => contract.profit)).toEqual([0.32, -0.35]);
        expect(handlers.size).toBe(0);
        expect(transactions).toHaveBeenCalledTimes(4);
        subscriptions.forEach(subscription => subscription.unsubscribe());
    });
});

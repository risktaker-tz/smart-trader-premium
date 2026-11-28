import { observer } from '@/external/bot-skeleton/utils/observer';

type ContractHandler = (contract: Record<string, any>) => void;

/** A purchased leg outlives the Lab view and the run that bought it. */
export const createHedgeContractPublisher = (
    handlers: [ContractHandler | undefined, ContractHandler | undefined],
    accountID: string,
    getCurrentAccountID: () => string = () => accountID,
): ContractHandler => contract => {
    const update = { ...contract, accountID };
    if (getCurrentAccountID() !== accountID) {
        // Keep the original account's transaction accurate without replacing
        // the new account's active Summary card or run-panel state.
        handlers[1]?.(update);
        return;
    }
    // Run-panel Stop/navigation can remove these shared store listeners.
    // Restore each exact handler once before publishing a real leg update;
    // other bot.contract subscribers retain the existing event flow.
    handlers.forEach(handler => {
        if (!handler) return;
        observer.unregister('bot.contract', handler);
        observer.register('bot.contract', handler);
    });
    observer.emit('bot.contract', update);
};

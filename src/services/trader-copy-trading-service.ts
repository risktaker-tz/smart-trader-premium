import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
const LEGACY_TRADER_STORAGE_KEY = premiumDerivKey('trader_accounts_states');

/**
 * Removes browser data left by the retired client-side copy-trading flow.
 * Active copier credentials live encrypted on the server and are not touched on logout.
 */
export const clearAllTraderData = async (): Promise<void> => {
    localStorage.removeItem(LEGACY_TRADER_STORAGE_KEY);
};

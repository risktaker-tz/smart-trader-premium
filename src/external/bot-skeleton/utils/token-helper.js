import { premiumDerivKey } from '@/utils/premium/deriv-session-storage';
export const getTokenList = () => {
    const tokenList = localStorage.getItem(premiumDerivKey('tokenList'));
    return JSON.parse(tokenList || '{}');
};

export const removeAllTokens = () => {
    localStorage.removeItem(premiumDerivKey('tokenList'));
};

import { isVerifiedPremiumDerivAccount, premiumDerivKey } from '@/utils/premium/deriv-session-storage';
import { getAppId, getSocketURL } from '@/components/shared';
import { website_name } from '@/utils/site-config';
import DerivAPIBasic from '@deriv/deriv-api/dist/DerivAPIBasic';
import { getInitialLanguage } from '@deriv-com/translations';
import APIMiddleware from './api-middleware';
import DerivV1CompatibilityClient from './deriv-api-compat';
import { USE_DERIV_V1_API } from './deriv-api-config';

export const generateDerivApiInstance = ({ token, accountId } = {}) => {
    if (USE_DERIV_V1_API) {
        return new DerivV1CompatibilityClient({
            token: token || V2GetActiveToken(),
            accountId: accountId || V2GetActiveClientId(),
        });
    }

    const cleanedServer = getSocketURL().replace(/[^a-zA-Z0-9.]/g, '');
    const appId = getAppId();
    const cleanedAppId = appId?.replace?.(/[^a-zA-Z0-9]/g, '') ?? appId;
    const socket_url = `wss://${cleanedServer}/websockets/v3?app_id=${cleanedAppId}&l=${getInitialLanguage()}&brand=${website_name.toLowerCase()}`;
    const deriv_socket = new WebSocket(socket_url);
    const deriv_api = new DerivAPIBasic({
        connection: deriv_socket,
        middleware: new APIMiddleware({}),
    });
    return deriv_api;
};

export const getLoginId = () => {
    const login_id = localStorage.getItem(premiumDerivKey('active_loginid'));
    if (login_id && login_id !== 'null') return login_id;
    return null;
};

export const V2GetActiveToken = () => {
    // CRITICAL: active_loginid is the SINGLE SOURCE OF TRUTH
    // Fail fast if storage is corrupted - no fallbacks
    const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
    
    if (!activeLoginid) {
        return null;
    }
    
    // Get token from accountsList (single source of truth)
    const accountsListStr = localStorage.getItem(premiumDerivKey('accountsList'));
    if (!accountsListStr) {
        console.error('No accountsList found - storage corrupted');
        return null;
    }
    
    try {
        const accountsList = JSON.parse(accountsListStr);
        const token = accountsList[activeLoginid];
        
        if (!token) {
            console.error('Token not found for active account:', activeLoginid);
            console.error('Storage is corrupted - trigger reauth');
            return null;
        }
        
        return isVerifiedPremiumDerivAccount(token, activeLoginid) ? token : null;
    } catch (error) {
        console.error('Error parsing accountsList:', error);
        console.error('Storage is corrupted - trigger reauth');
        return null;
    }
};

export const V2GetActiveClientId = () => {
    const activeLoginid = localStorage.getItem(premiumDerivKey('active_loginid'));
    return activeLoginid || null;
};

export const getToken = () => {
    const active_loginid = getLoginId();
    const client_accounts = JSON.parse(localStorage.getItem(premiumDerivKey('accountsList'))) ?? undefined;
    const active_account = (client_accounts && client_accounts[active_loginid]) || {};
    return {
        token: active_account ?? undefined,
        account_id: active_loginid ?? undefined,
    };
};

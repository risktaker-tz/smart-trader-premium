import { useCallback } from 'react';
import { generateDerivOAuthUrl } from '@/utils/deriv-oauth';
import { useDerivSignup } from './useDerivSignup';

/** The landing login remains separate from the configured signup redirect. */
export const useAuthActions = () => {
    const signup = useDerivSignup();

    const handleLogin = useCallback(async () => {
        try {
            const oauthUrl = await generateDerivOAuthUrl();
            window.location.replace(oauthUrl);
        } catch (error) {
            console.error('Login redirection failed:', error);
        }
    }, []);

    return { handleLogin, ...signup };
};

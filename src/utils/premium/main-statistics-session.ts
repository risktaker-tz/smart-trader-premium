/**
 * Administrator Statistics deliberately authorizes through Main's /callback.
 * These unscoped keys are Main's and must not be read by Premium member code.
 */
export const getActiveDerivStatisticsSession = () => {
    const read = (key: string) => (window.localStorage.getItem(key) || '').trim();
    const loginId = read('active_loginid');

    if (loginId) {
        try {
            const accounts = JSON.parse(read('accountsList') || '{}');
            const token = accounts?.[loginId];
            if (typeof token === 'string' && token.trim()) return { loginId, token: token.trim() };
        } catch {
            // Some Main sessions only have the single-token representation.
        }
    }

    const token = read('authToken') || read('session_token') || read('callback_token');
    return token ? { loginId: loginId || 'deriv-active-session', token } : null;
};

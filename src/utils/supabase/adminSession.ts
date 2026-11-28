import { adminApiLogin, adminApiValidate } from './adminApi';

const ADMIN_SESSION_TOKEN_KEY = 'admin_session_token';
const ADMIN_SESSION_USERNAME_KEY = 'admin_username';
const ADMIN_SESSION_EXPIRES_AT_KEY = 'admin_session_expires_at';

export type TAdminLoginResult = {
    success: boolean;
    rateLimited?: boolean;
    remainingAttempts?: number;
    session_token?: string;
    expires_at?: string;
    username?: string;
    legacy?: boolean;
};

export const getAdminSessionToken = () => sessionStorage.getItem(ADMIN_SESSION_TOKEN_KEY) || '';

export const getAdminUsername = () =>
    sessionStorage.getItem(ADMIN_SESSION_USERNAME_KEY) || sessionStorage.getItem('adminUser') || '';

export const clearAdminSession = () => {
    sessionStorage.removeItem(ADMIN_SESSION_TOKEN_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_USERNAME_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_EXPIRES_AT_KEY);
    sessionStorage.removeItem('admin_logged_in');
    sessionStorage.removeItem('adminUser');
};

export const setAdminSession = (username: string, token?: string, expires_at?: string) => {
    sessionStorage.setItem(ADMIN_SESSION_USERNAME_KEY, username);
    sessionStorage.setItem('adminUser', username);

    if (token && expires_at) {
        sessionStorage.setItem(ADMIN_SESSION_TOKEN_KEY, token);
        sessionStorage.setItem(ADMIN_SESSION_EXPIRES_AT_KEY, expires_at);
        sessionStorage.removeItem('admin_logged_in');
    }
};

export const hasAdminSession = () => {
    const token = getAdminSessionToken();
    const expires_at = sessionStorage.getItem(ADMIN_SESSION_EXPIRES_AT_KEY);

    if (token && expires_at) {
        return Date.parse(expires_at) > Date.now();
    }

    clearAdminSession();
    return false;
};

export const requireAdminSessionToken = () => {
    const token = getAdminSessionToken();

    if (!token) {
        throw new Error('Admin session is missing. Log out and log in again after applying the hardening migration.');
    }

    return token;
};

export const adminLogin = async (username: string, password: string): Promise<TAdminLoginResult> => {
    const { data, error } = await adminApiLogin<TAdminLoginResult>(username, password);

    if (error) {
        throw error;
    }

    return data as TAdminLoginResult;
};

export const validateAdminSession = async () => {
    const token = getAdminSessionToken();

    if (!token) {
        return hasAdminSession();
    }

    const isValid = await adminApiValidate();
    if (!isValid) {
        clearAdminSession();
        return false;
    }

    return true;
};

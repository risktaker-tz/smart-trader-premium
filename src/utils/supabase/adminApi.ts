export type TAdminApiResult<T> = {
    data: T | null;
    error: Error | null;
};

const ADMIN_API_URL = `${process.env.PREMIUM_BASE_PATH || '/premium'}/api/admin`;

const getAdminSessionToken = () => sessionStorage.getItem('admin_session_token') || '';

const parseResponse = async <T>(response: Response): Promise<TAdminApiResult<T>> => {
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
        return { data: null, error: new Error(payload.error || 'Admin request failed.') };
    }
    return { data: (payload.data ?? payload) as T, error: null };
};

export const adminApiLogin = async <T>(username: string, password: string): Promise<TAdminApiResult<T>> => {
    const response = await fetch(ADMIN_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'login', username, password }),
    });
    if (response.status === 401 || response.status === 429) {
        const payload = await response.json().catch(() => ({}));
        return { data: payload as T, error: null };
    }
    return parseResponse<T>(response);
};

export const adminApiValidate = async (): Promise<boolean> => {
    const token = getAdminSessionToken();
    if (!token) return false;
    const response = await fetch(ADMIN_API_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'validate' }),
    });
    if (!response.ok) return false;
    const payload = await response.json().catch(() => ({}));
    return payload.valid === true;
};

export const adminRpc = async <T>(action: string, args: Record<string, unknown> = {}): Promise<TAdminApiResult<T>> => {
    const token = getAdminSessionToken();
    if (!token) return { data: null, error: new Error('Admin session is missing.') };
    const response = await fetch(ADMIN_API_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action, args }),
    });
    return parseResponse<T>(response);
};

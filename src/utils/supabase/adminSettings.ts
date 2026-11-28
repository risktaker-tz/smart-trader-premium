import { getAdminUsername } from './adminSession';
import { adminRpc } from './adminApi';

export type TAdminCredentialUpdate = {
    success: boolean;
    error?: string;
    message?: string;
};

/**
 * Update admin password with verification
 * Requires old password to be correct before updating
 */
export const updateAdminPassword = async (
    username: string,
    oldPassword: string,
    newPassword: string
): Promise<TAdminCredentialUpdate> => {
    try {
        const { data, error } = await adminRpc<TAdminCredentialUpdate>('fn_update_admin_password', {
            p_username: username,
            p_old_password: oldPassword,
            p_new_password: newPassword,
        });

        if (error) {
            console.error('Error updating admin password:', error);
            return { success: false, error: error.message };
        }

        // The RPC function returns a JSON object with success/error fields
        return data as TAdminCredentialUpdate;
    } catch (error) {
        console.error('Failed to update admin password:', error);
        return { success: false, error: 'An unexpected error occurred' };
    }
};

/**
 * Update admin username with password verification
 * Requires correct password before updating username
 */
export const updateAdminUsername = async (
    currentUsername: string,
    newUsername: string,
    password: string
): Promise<TAdminCredentialUpdate> => {
    try {
        const { data, error } = await adminRpc<TAdminCredentialUpdate>('fn_update_admin_username', {
            p_current_username: currentUsername,
            p_new_username: newUsername,
            p_password: password,
        });

        if (error) {
            console.error('Error updating admin username:', error);
            return { success: false, error: error.message };
        }

        // The RPC function returns a JSON object with success/error fields
        return data as TAdminCredentialUpdate;
    } catch (error) {
        console.error('Failed to update admin username:', error);
        return { success: false, error: 'An unexpected error occurred' };
    }
};

/**
 * Get current admin username from session storage
 */
export const getCurrentAdminUsername = (): string | null => {
    return getAdminUsername();
};

import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from '@/utils/supabase/client';

type TPasswordChange = {
    memberId: string;
    currentPassword: string;
    newPassword: string;
    confirmation: string;
};

export const changeMemberPassword = async ({
    memberId,
    currentPassword,
    newPassword,
    confirmation,
}: TPasswordChange): Promise<string | null> => {
    if (!currentPassword) return 'Enter your current password.';
    if (newPassword.length < 8 || newPassword.length > 128) return 'Use 8 to 128 characters for the new password.';
    if (newPassword !== confirmation) return 'The new passwords do not match.';
    if (newPassword === currentPassword) return 'Choose a different new password.';

    const {
        data: { session },
        error: sessionError,
    } = await supabase.auth.getSession();
    const token = session?.access_token;
    if (sessionError || !token) return 'Your member session could not be verified. Sign in again and retry.';

    const {
        data: { user },
        error: userError,
    } = await supabase.auth.getUser(token);
    if (userError || !user?.email || !user.email_confirmed_at || user.id !== memberId) {
        return 'Your member session could not be verified. Sign in again and retry.';
    }

    // Use the native Auth endpoint with the exact verified token. The pinned SDK
    // predates the current_password type. Do not create a second session or expose
    // passwords to the app API. Release requires provider enforcement in Premium Auth.
    const response = await fetch(new URL('/auth/v1/user', SUPABASE_URL), {
        method: 'PUT',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: {
            apikey: SUPABASE_ANON_KEY,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ current_password: currentPassword, password: newPassword }),
    });
    if (response.ok) return null;
    if (response.status === 429) return 'Too many attempts. Wait a moment before trying again.';
    if (response.status === 401) return 'Your session expired. Sign in again and retry.';
    return 'Could not change your password. Check your current password and the new password requirements.';
};

import { supabase } from '@/utils/supabase/client';
import { fetchPremiumMe, type TPremiumMe } from '@/utils/premium/api';

type TAccessResult =
    | { state: 'approved' | 'restricted'; me: TPremiumMe }
    | { state: 'signed_out' | 'unavailable'; me: null };

const unavailable: TAccessResult = { state: 'unavailable', me: null };
const signedOut: TAccessResult = { state: 'signed_out', me: null };

/** Never confuse an unavailable authorization check with a sign-out or entitlement denial. */
const readOnce = async (): Promise<TAccessResult> => {
    try {
        const { data, error } = await supabase.auth.getSession();
        if (error) return error.name === 'AuthSessionMissingError' ? signedOut : unavailable;
        const token = data.session?.access_token;
        if (!token) return signedOut;

        // Use this exact session snapshot instead of locking/reading auth again.
        const response = await fetchPremiumMe(token);
        if (!response.ok || !response.data || !response.data.profile?.id) return unavailable;
        if (response.data.access === 'granted') return { state: 'approved', me: response.data };
        if (response.data.access === 'restricted') return { state: 'restricted', me: response.data };
        return unavailable;
    } catch {
        return unavailable;
    }
};

export const readPremiumAccess = async (): Promise<TAccessResult> => {
    const first = await readOnce();
    if (first.state !== 'unavailable') return first;

    // A bounded retry picks up any concurrent token refresh and transient network failure.
    await new Promise(resolve => setTimeout(resolve, 600));
    return readOnce();
};
